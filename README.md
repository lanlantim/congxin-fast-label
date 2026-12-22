# Congxin Fast Label

局域网标签设计、PDF 输出和集中打印系统。浏览器负责编辑，Windows 主机运行 ASP.NET Core 服务并通过 SumatraPDF 调用已安装的打印机。

## 当前功能

- Preact + Konva 毫米坐标标签编辑器；
- 单行/多行文字、CODE128 条码、矩形、椭圆、线条；
- 对象移动、缩放、旋转、锁定、层级、撤销和重做；
- PDF 页面导入并选择页码，以高分辨率图片叠加；
- 300 DPI PDF 导出；
- SQLite 模板保存、版本检查、复制、共享和私有权限；
- 本地账号、内置管理员、首次登录改密和用户权限管理；
- 打印配置、打印队列、SumatraPDF 静默打印和记录；
- Windows x64 自包含发布，无需安装 .NET 或 IIS。

详细方案见 [PROJECT_PLAN.md](PROJECT_PLAN.md)，视觉规范见 [DESIGN.md](DESIGN.md)。

## 开发环境

- .NET 8 SDK
- Node.js 22.12+（推荐当前 LTS）及 npm

```bash
(cd client && npm ci && npm run build)
read -rsp '设置初始管理员密码（至少 10 字符）: ' BootstrapAdmin__Password; echo
BootstrapAdmin__Password="$BootstrapAdmin__Password" dotnet run --project src/WebLabel.Server
```

访问 `http://localhost:57081`。

初始管理员用户名为 `admin`，可用 `BootstrapAdmin__Username` 覆盖。全新数据库必须显式配置 `BootstrapAdmin__Password`（或 `BootstrapAdmin:Password`）；没有默认密码。登录后界面会要求改密；已有数据库不会因启动配置变动而重置密码。管理员可在「系统设置 → 用户权限」创建其他本地账号。

## 验证

```bash
(cd client && npm run build && npm audit --audit-level=moderate)
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
```

## Windows 下载与运行

在 [GitHub Releases](https://github.com/lanlantim/congxin-fast-label/releases) 下载 `congxin-fast-label-*-win-x64.zip`，完整解压后从该目录打开 PowerShell。此包是便携版，不需要安装向导或预装 .NET。

首次启动需要创建初始管理员密码（至少 10 个字符）：

```powershell
$password = Read-Host '设置初始管理员密码' -AsSecureString
$env:BootstrapAdmin__Password = [pscredential]::new('admin', $password).GetNetworkCredential().Password
try { .\CongxinFastLabel.exe } finally { Remove-Item Env:BootstrapAdmin__Password }
```

打开 `http://localhost:57081`，使用 `admin` 登录并修改初始密码。有了本地数据库后，无需在下次启动时重复设置。只在受信任的局域网内使用，不要把服务直接暴露到公网。当前后端 PDF 依赖间接使用的 ImageSharp 仍有[已知安全公告](https://github.com/advisories/GHSA-2cmq-823j-5qj8)，不要处理不可信来源的图片。

## 从源码构建 Windows 版

在 PowerShell 中：

```powershell
./scripts/publish-win-x64.ps1
```

或在 Linux/macOS 中：

```bash
./scripts/publish-win-x64.sh
```

产物位于 `artifacts/win-x64`。复制整个目录到 Windows 即可运行：

```powershell
./CongxinFastLabel.exe
```

首次运行 Windows 发布包也要为运行进程配置 `BootstrapAdmin:Password`，再用本地管理员账号登录并改密。不要提交含密码的部署配置。生产主机需要安装打印机驱动，并将 `SumatraPDF.exe` 放到发布目录的 `tools` 子目录。未放置 SumatraPDF 时，编辑、保存和 PDF 导出仍可使用，但打印任务会失败并记录明确错误。

## 打印 API

需要从其他应用提交打印任务时，使用独立的 [动态打印 API](doc/DYNAMIC_PRINTING.md)。该接口使用管理员创建的 API Key，不用于用户登录。

## 生产数据

运行数据位于发布目录下的 `data`。更新程序前备份该目录和 `appsettings.json`，不要用新发布包覆盖已有 `data`。公开版使用独立数据库；不要直接拿原系统的数据目录部署公开版。

## 许可证

本项目源码采用 [MIT 许可证](LICENSE)。Windows ZIP 中的第三方组件保留原许可证，相关声明位于 `third-party-licenses/` 目录及组件自身的许可文件中。
