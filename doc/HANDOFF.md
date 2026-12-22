# Congxin Fast Label 维护交接

## 项目结构

- `client/`：Preact + Vite；Konva 标签编辑器按需加载。
- `src/WebLabel.Server/`：ASP.NET Core 8 Minimal API；同源静态托管；`Data/AppDatabase.cs` 管理 SQLite。
- `tests/`：后端回归测试。
- `scripts/`：Windows 自包含发布和部署脚本。
- `doc/`：运行手册和动态打印接口说明。

默认端口为 `57081`。开发、首次管理员初始化、构建和测试命令见 [README](../README.md)。

## 登录与打印

账号由本地 SQLite 管理。首个管理员由启动配置初始化；登录后修改初始密码，再为其他用户创建账号。外部应用可使用独立的 [打印 API](DYNAMIC_PRINTING.md)，其 API Key 不提供用户身份或浏览器会话。

Windows 自包含发布不需要预装 .NET、Node.js、IIS 或 SQLite。服务注册、SumatraPDF 及共享打印机配置见[运行手册](OPERATIONS.md)。

## 数据和升级规则

- 源码仓库不含模板、账号、运行配置或原系统的数据库。
- 每次升级前备份生产 `appsettings.json` 和 `data/`；保留 `tools/`、`fonts/`、`logs/` 和备份。
- 升级后检查 `CongxinFastLabel` 服务、`/api/health`、浏览器显示版本和打印工具。

## 维护约束

物理几何使用毫米，屏幕缩放不能改几何。模板 JSON 是编辑源，PDF 是输出；修改模板字段前添加迁移。私有模板权限在后端校验；不记录密码、API Key 或认证请求体。SumatraPDF 参数继续通过校验后的结构化字段与 `ProcessStartInfo.ArgumentList` 构造。
