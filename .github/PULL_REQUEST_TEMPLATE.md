## 改动说明

<!-- 这个 PR 改了什么？为什么需要？关联的 Issue 或设计讨论是什么？ -->

关联 Issue：<!-- 例如 Closes #123；没有可写“无” -->

## 改动类型

- [ ] 缺陷修复
- [ ] 新功能或交互改进
- [ ] 文档、测试或开源治理
- [ ] 重构、性能或依赖更新（请说明范围与风险）
- [ ] 品牌、界面或截图更新

## 验证

请勾选实际执行过的命令，并在下方贴出关键结果；未执行的项目请说明原因。

- [ ] `npm run build`（TypeScript 类型检查 + Vite 生产构建）
- [ ] `npm test`（Vitest 单元测试）
- [ ] `cargo test --manifest-path src-tauri/Cargo.toml --locked`
- [ ] 浏览器 E2E：先 `npm run dev`，再 `node scripts/e2e-check.mjs`（可注明运行的场景组）
- [ ] 真实桌面程序或 release 手工验证（涉及原生对话框、窗口、关闭拦截、asset 图片、安装包等时填写验证项）

验证结果 / 说明：

```text
（例如：npm test 44 passed；cargo test 68 passed；E2E 指定场景通过）
```

## UI / 品牌改动（如适用）

<!-- 附上改动前 / 改动后截图或短录屏说明，注明测试的窗口尺寸与是否开启 reduced-motion；截图中不得包含个人路径、真实文档或其他隐私。 -->

- [ ] 不涉及 UI / 品牌改动
- [ ] 已附前后对比截图，并确认截图已脱敏

## 文档与 CHANGELOG

- [ ] 用户可感知的变更已补充到 `CHANGELOG.md` 的 `[Unreleased]`
- [ ] 已同步更新 README / 快捷键表 / `docs/ARCHITECTURE.md` / `docs/TESTING.md` / 关于对话框版本号等受影响内容（或说明无需更新）
- [ ] 新增行为有对应测试，或已说明未添加测试的原因

## 提交前确认

- [ ] 改动聚焦本 PR 的目的，没有混入无关重构或格式化。
- [ ] 已遵守 [行为准则](https://github.com/Blackn-L/Lullquill/blob/main/CODE_OF_CONDUCT.md)，并阅读 [贡献指南](https://github.com/Blackn-L/Lullquill/blob/main/CONTRIBUTING.md)。
- [ ] 未提交 secrets、token、证书、个人邮箱、本机绝对路径或真实私人文档内容。
- [ ] 未提交构建产物（`dist/`、`src-tauri/target/`、`release/`、`scripts/screenshots/` 等）；`docs/screenshots/` 仅包含有意更新的脱敏截图。
- [ ] 如涉及安全边界（CSP、capabilities、外部链接、文件路径、Markdown 渲染），已在描述中说明威胁与验证方式。
