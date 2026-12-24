//! 进程内按路径键串行化的锁注册表（纯标准库，不依赖 Tauri）。
//!
//! 用于把「读取当前状态 → 校验 → 原子替换/重命名」整个临界区按目标路径串行执行，消除同一进程内
//! 并发调用之间的 TOCTOU 窗口。锁按需创建；`action` 正常返回后，若该键已无其它持有者或等待者，
//! 表项会从注册表移除。`action` panic 时互斥锁会中毒（后续调用恢复内部值继续使用），该键的表项
//! 可能保留复用，表项数量最多为曾经发生 panic 的不同键数。
//!
//! 注意：这只覆盖本进程内的并发。其它进程直接改写磁盘文件仍可能落在检查与提交之间，操作系统
//! 文件系统 API 并没有提供对普通文件的通用 compare-and-swap，这一部分只能尽力而为。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

type LockTable = Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>;

fn registry() -> &'static LockTable {
    static REGISTRY: OnceLock<LockTable> = OnceLock::new();
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock_for(key: &Path) -> Arc<Mutex<()>> {
    let mut table = registry()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let lock = table
        .entry(key.to_path_buf())
        .or_insert_with(|| Arc::new(Mutex::new(())));
    Arc::clone(lock)
}

/// 释放本地持有的 `Arc` 后，若注册表里只剩它自己这一份引用，就把表项移除。
fn release(key: &Path, lock: Arc<Mutex<()>>) {
    let mut table = registry()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    // 注册表自身持有一份强引用，本函数参数是第二份；没有其它持有者/等待者时计数恰为 2。
    if Arc::strong_count(&lock) == 2 {
        if let Some(existing) = table.get(key) {
            if Arc::ptr_eq(existing, &lock) {
                table.remove(key);
            }
        }
    }
    drop(table);
    drop(lock);
}

/// 在键 `key` 对应的进程级互斥锁内执行 `action`，内部互斥守卫在 `action` 返回（或展开）时释放；
/// 正常返回后再回收该键已无使用者的注册表表项。不同键之间互不阻塞。
///
/// 若持锁线程此前因 panic 中毒，这里恢复内部值继续使用：临界区内的文件写入本身是原子的，
/// 后续调用重新读取真实状态即可，不需要因为一次 panic 永久拒绝服务。
pub(crate) fn with_path_lock<T>(key: &Path, action: impl FnOnce() -> T) -> T {
    let lock = lock_for(key);
    let result = {
        let _guard = lock.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        action()
    };
    release(key, lock);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    static NEXT_KEY: AtomicU64 = AtomicU64::new(0);

    fn unique_key(tag: &str) -> PathBuf {
        let id = NEXT_KEY.fetch_add(1, Ordering::SeqCst);
        PathBuf::from(format!("lullquill-path-lock-test-{tag}-{id}"))
    }

    fn assert_registry_empty_for(key: &Path) {
        // 测试都在独立线程结束后调用；等待片刻让 release 完成（join 已保证），直接查表即可。
        let table = registry()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        assert!(
            !table.contains_key(key),
            "空闲路径的锁表项应被回收：{key:?}"
        );
    }

    #[test]
    fn same_key_calls_are_serialized() {
        let key = unique_key("same");
        let (first_entered_tx, first_entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let (second_entered_tx, second_entered_rx) = mpsc::channel();

        let first_key = key.clone();
        let first = thread::spawn(move || {
            with_path_lock(&first_key, || {
                first_entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            });
        });
        first_entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("第一个调用应进入临界区");

        let second_key = key.clone();
        let second = thread::spawn(move || {
            with_path_lock(&second_key, || {
                second_entered_tx.send(()).unwrap();
            });
        });

        // 第一个调用仍持锁：第二个调用不得进入临界区。
        assert!(
            second_entered_rx
                .recv_timeout(Duration::from_millis(150))
                .is_err(),
            "相同键的第二个调用必须在锁外等待"
        );

        release_tx.send(()).unwrap();
        second_entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("第一个调用释放后第二个调用应进入临界区");
        first.join().unwrap();
        second.join().unwrap();
        assert_registry_empty_for(&key);
    }

    #[test]
    fn independent_keys_are_not_blocked_by_each_other() {
        let held_key = unique_key("held");
        let other_key = unique_key("other");
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();

        let held = held_key.clone();
        let holder = thread::spawn(move || {
            with_path_lock(&held, || {
                entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            });
        });
        entered_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("持锁线程应进入临界区");

        // held_key 仍被占用时，不同键的调用必须能立即完成，不能被全局锁错误串行化。
        let (done_tx, done_rx) = mpsc::channel();
        let other = other_key.clone();
        let independent = thread::spawn(move || {
            with_path_lock(&other, || {
                done_tx.send(()).unwrap();
            });
        });
        done_rx
            .recv_timeout(Duration::from_secs(2))
            .expect("不同键的调用不应等待另一个键的临界区");
        independent.join().unwrap();

        release_tx.send(()).unwrap();
        holder.join().unwrap();
        assert_registry_empty_for(&held_key);
        assert_registry_empty_for(&other_key);
    }

    #[test]
    fn registry_entry_is_reused_while_waiters_exist_and_removed_afterwards() {
        let key = unique_key("reuse");
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let held = key.clone();
        let holder = thread::spawn(move || {
            with_path_lock(&held, || {
                entered_tx.send(()).unwrap();
                release_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            });
        });
        entered_rx.recv_timeout(Duration::from_secs(5)).unwrap();

        let waiter_key = key.clone();
        let (waiter_done_tx, waiter_done_rx) = mpsc::channel();
        let waiter = thread::spawn(move || {
            with_path_lock(&waiter_key, || {
                waiter_done_tx.send(()).unwrap();
            });
        });
        // 给等待者时间真正阻塞在该键的互斥锁上。
        thread::sleep(Duration::from_millis(80));
        release_tx.send(()).unwrap();
        waiter_done_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("等待者应在持有者释放后继续");
        holder.join().unwrap();
        waiter.join().unwrap();
        assert_registry_empty_for(&key);
    }
}
