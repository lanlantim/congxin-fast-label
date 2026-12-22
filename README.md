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

详细方案见仓库中的 [PROJECT_PLAN.md](https://github.com/lanlantim/congxin-fast-label/blob/main/PROJECT_PLAN.md)，视觉规范见 [DESIGN.md](https://github.com/lanlantim/congxin-fast-label/blob/main/DESIGN.md)。

## 开发环境

- .NET 8 SDK
- Node.js 22.12+（推荐当前 LTS）及 npm

```bash
(cd client && npm ci && npm run build)
dotnet run --project src/WebLabel.Server
```

访问 `http://localhost:57081`。

全新数据库首次访问时，在运行程序的电脑上用浏览器设置 `admin` 的密码（至少 6 个字符），不用设置环境变量。没有默认密码，其他电脑不能抢先初始化。已有数据库继续使用原账号和密码。管理员可在「系统设置 → 用户权限」创建其他本地账号。

## 验证

```bash
(cd client && npm run build && npm audit --audit-level=moderate)
dotnet test tests/WebLabel.Server.Tests/WebLabel.Server.Tests.csproj -c Release
```

## Windows 下载与运行

在 [GitHub Releases](https://github.com/lanlantim/congxin-fast-label/releases) 下载 `congxin-fast-label-*-win-x64.zip` 并完整解压。根目录直接运行 `CongxinFastLabel.exe`，不会看到一长串 DLL。已附带 SumatraPDF 便携版，不需要安装 .NET 或另下载 PDF 打印工具；实际打印仍需在 Windows 安装打印机和驱动。

- **临时测试：** 双击 `CongxinFastLabel.exe`。关闭控制台即停止。
- **后台常驻：** 先关闭控制台，再双击 `install-service.cmd` 并批准管理员提示。服务立即启动、开机自启，不需要保持控制台开启。建议先将程序放在固定目录，例如 `C:\CongxinFastLabel`。
- **移除服务：** 双击 `uninstall-service.cmd` 并批准管理员提示。仅停止并注销服务，保留程序、配置和数据。也可在 `services.msc` 中手动启动或停止。详见[运行手册](doc/OPERATIONS.md)。

在运行程序的电脑上打开 `http://localhost:57081`，首次设置至少 6 个字符的管理员密码；之后使用 `admin` 正常登录。不要把服务直接暴露到公网。后端 PDF 依赖间接使用的 ImageSharp 仍有[已知安全公告](https://github.com/advisories/GHSA-2cmq-823j-5qj8)，不要处理不可信来源的图片。

## 从源码构建 Windows 版

除上述开发工具外，打包需要 Python 3.11+。在 PowerShell 中：

```powershell
./scripts/publish-win-x64.ps1
```

或在 Linux/macOS 中：

```bash
./scripts/publish-win-x64.sh
```

产物位于 `artifacts/`：Windows ZIP、SumatraPDF 对应源码归档及两者的 SHA-256 校验文件。解压整个 Windows ZIP 后运行 `CongxinFastLabel.exe`。

## 打印 API

需要从其他应用提交打印任务时，使用独立的 [动态打印 API](doc/DYNAMIC_PRINTING.md)。该接口使用管理员创建的 API Key，不用于用户登录。

## 生产数据

运行数据位于发布目录下的 `data`。[升级到新版](doc/OPERATIONS.md#从旧版迁移到干净目录)前先停止旧程序，备份 `data` 和 `appsettings.json`。如果想去掉旧版遗留的 DLL，请解压到新目录，再迁移配置及数据，不要直接覆盖解压。公开版使用独立数据库；不要直接拿原系统的数据目录部署公开版。

## 许可证

本项目源码采用 [MIT 许可证](LICENSE)。另附的官方 SumatraPDF 3.6.1 便携版是独立程序，**不适用本项目的 MIT 许可证**。Windows ZIP 的 `third-party-licenses/SumatraPDF/` 保留上游的 GPLv3、BSD、MuPDF 的 AGPLv3、作者及其他依赖声明。与 EXE 匹配的 `sumatrapdf-3.6.1-corresponding-source.tar.gz` 在同一 GitHub Release 中免费下载。其他第三方组件也保留各自的许可。
