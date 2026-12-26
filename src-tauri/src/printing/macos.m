#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>
#include <stdbool.h>

typedef void (*LQPrintCompletion)(void *context, const char *error);

@interface LQPrintJob : NSObject
@property(nonatomic, strong) WKWebView *webView;
@property(nonatomic, strong) NSPrintOperation *operation;
@property(nonatomic, weak) NSWindow *printSheet;
@property(nonatomic) BOOL exporting;
@property(nonatomic) void *context;
@property(nonatomic) LQPrintCompletion complete;
@end

// 只在主线程读写。异步打印期间保留委托、操作和 WebView，避免重入同一打印会话。
static LQPrintJob *activeJob;

@implementation LQPrintJob
- (void)finish:(const char *)error {
    if (activeJob != self) {
        return;
    }
    [NSNotificationCenter.defaultCenter removeObserver:self];
    LQPrintCompletion complete = self.complete;
    void *context = self.context;
    activeJob = nil;
    complete(context, error);
}

- (void)windowWillClose:(NSNotification *)notification {
    // 直接关闭父窗口可能只隐藏面板，AppKit 将一直等用户选择。
    NSWindow *window = notification.object;
    if (self.printSheet == window.attachedSheet) {
        [self.printSheet cancelOperation:nil];
    }
}

- (void)didPrint:(NSPrintOperation *)operation success:(BOOL)success contextInfo:(void *)context {
    // AppKit 可能在打印线程回调。回到主线程再释放 WebView 和通知 Rust。
    dispatch_async(dispatch_get_main_queue(), ^{
        BOOL cancelled = !self.exporting && [operation.printInfo.jobDisposition isEqual:NSPrintCancelJob];
        if (success || cancelled) {
            [self finish:NULL];
        } else {
            [self finish:self.exporting ? "无法生成 PDF 文件。" : "打印失败。"];
        }
    });
}
@end

void lullquill_print(void *webview, const char *path, double widthMM, double heightMM,
                     double marginMM, bool pageNumbers, void *context, LQPrintCompletion complete) {
    if (activeJob || NSPrintOperation.currentOperation) {
        complete(context, "已有打印任务正在进行。");
        return;
    }

    LQPrintJob *job = [LQPrintJob new];
    job.context = context;
    job.complete = complete;
    job.exporting = path != NULL;
    activeJob = job;

    @try {
        WKWebView *view = (__bridge WKWebView *)webview;
        NSWindow *window = view.window;
        if (!window) {
            [job finish:"打印窗口已关闭。"];
            return;
        }
        if (!job.exporting && window.attachedSheet) {
            [job finish:"请先关闭当前对话框。"];
            return;
        }
        job.webView = view;

        const double pointsPerMM = 72.0 / 25.4;
        NSPrintInfo *info = [NSPrintInfo.sharedPrintInfo copy];
        info.paperSize = NSMakeSize(widthMM * pointsPerMM, heightMM * pointsPerMM);
        CGFloat margin = marginMM * pointsPerMM;
        NSSize paper = info.paperSize;
        if (!(margin >= 0 && paper.width > 2 * margin && paper.height > 2 * margin)) {
            [job finish:"打印纸张或页边距无效。"];
            return;
        }
        info.leftMargin = info.rightMargin = info.topMargin = info.bottomMargin = margin;
        info.scalingFactor = 1;
        [info dictionary][NSPrintAllPages] = @YES;
        [info dictionary][NSPrintSelectionOnly] = @NO;
        // WebKit 尚不绘制 CSS 页边框中的页码，使用系统页眉和页脚。
        [info dictionary][NSPrintHeaderAndFooter] = @(pageNumbers);
        if (path) {
            NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path isDirectory:NO relativeToURL:nil];
            if (!url) {
                [job finish:"PDF 临时文件路径无效。"];
                return;
            }
            info.jobDisposition = NSPrintSaveJob;
            [info dictionary][NSPrintJobSavingURL] = url;
        } else {
            info.jobDisposition = NSPrintSpoolJob;
            [[info dictionary] removeObjectForKey:NSPrintJobSavingURL];
        }

        // Rust 以 -nodefaultlibs 链接，不能依赖 Clang 为 @available 注入的运行时。
        if (![view respondsToSelector:@selector(printOperationWithPrintInfo:)]) {
            [job finish:"打印和 PDF 导出需要 macOS 11 或更高版本。"];
            return;
        }
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunguarded-availability-new" // 由上面的 WebKit 方法检查保护。
        job.operation = [view printOperationWithPrintInfo:info];
#pragma clang diagnostic pop
        NSPrintOperation *operation = job.operation;
        if (!operation.view) {
            [job finish:"无法创建打印任务。"];
            return;
        }
        // 覆盖 WebView 标题，避免将文档文件名写入页眉及 PDF 元数据。
        operation.jobTitle = @"Lullquill";
        operation.showsPrintPanel = !job.exporting;
        operation.showsProgressPanel = !job.exporting;
        operation.canSpawnSeparateThread = YES;
        operation.view.frame = NSMakeRect(0, 0, paper.width - 2 * margin, paper.height - 2 * margin);
        // 同步 runOperation 会阻塞 WebKit 在主线程进行分页。
        [operation runOperationModalForWindow:window
                                     delegate:job
                               didRunSelector:@selector(didPrint:success:contextInfo:)
                                  contextInfo:NULL];
        if (!job.exporting) {
            job.printSheet = window.attachedSheet;
            [NSNotificationCenter.defaultCenter addObserver:job
                                                  selector:@selector(windowWillClose:)
                                                      name:NSWindowWillCloseNotification
                                                    object:window];
        }
    } @catch (NSException *exception) {
        [job finish:"无法启动打印任务。"];
    }
}
