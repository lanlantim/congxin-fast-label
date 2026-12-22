# CongxinFastLabel 运行与更新注意事项

## 首次创建 Windows 服务

必须使用管理员 PowerShell。假设程序目录为 `D:\congxin-fast-label`：

```powershell
sc.exe create CongxinFastLabel binPath= 'D:\congxin-fast-label\CongxinFastLabel.exe' start= auto DisplayName= 'CongxinFastLabel 标签服务'
sc.exe start CongxinFastLabel
sc.exe query CongxinFastLabel
```

首次启动前按 [README](../README.md) 配置初始管理员密码，确保服务进程能读取该配置。

停止服务：

```powershell
sc.exe stop CongxinFastLabel
```

`sc.exe` 的等号和值之间必须有空格，例如 `binPath= '...'`。

## 远程共享打印机

不要默认让 `SYSTEM` 账户访问远程共享打印机。`SYSTEM` 通常无法看到用户安装的远程打印机，会导致打印失败。

建议创建专用账户，例如 `webprint`：

1. 使用 `webprint` 安装远程共享打印机。
2. 使用该账户手动打印测试页。
3. 在 `services.msc` 中打开 `CongxinFastLabel` 属性的“登录”页。
4. 选择“此账户”，填写 `.`、反斜杠和 `webprint`，再输入密码。
5. 重启 CongxinFastLabel 服务。

服务账户必须能访问程序目录、SQLite 数据库、SumatraPDF、字体和打印机。

## 上传生产更新包

在测试主机运行：

```powershell
Set-ExecutionPolicy -Scope Process Bypass
cd D:\soft\congxin-fast-label
.\scripts\push-package-to-production.ps1
```

脚本交互询问生产主机 IP、用户名和密码，将包上传到 `D:\congxin-fast-label\tmp\congxin-fast-label-update-日期时间`。包中不包含生产的 `appsettings.json`、`data`、`tools`、`fonts` 和 `logs`。

## 在生产机升级

在生产 Windows 主机使用管理员 PowerShell：

```powershell
cd D:\congxin-fast-label\tmp\congxin-fast-label-update-日期时间
.\update-production.ps1
```

生产目录不是 `D:\congxin-fast-label` 时：

```powershell
.\update-production.ps1 -ProductionRoot '实际程序目录'
```

脚本会停止运行中的服务、备份 `data`、替换程序文件并按原状态恢复服务。服务原本已手动停止时，升级后仍保持停止。备份目录示例：`D:\congxin-fast-label\backups\20261001-120000-data`。

## 文件保护

升级时绝对不要覆盖生产的 `appsettings.json`、`data` 目录、`tools` 目录、`fonts` 目录和 `logs` 目录。它们分别保存服务配置、SQLite 数据库和模板、SumatraPDF、PDF 字体以及运行日志。

## 打印方向

- 纸张宽度大于高度：横向。
- 纸张宽度小于或等于高度：纵向。
- `60×60mm`、`80×80mm` 等正方形纸张按纵向处理。
- 标签原方向无法完整放入纸张时，承载 PDF 会将标签内容旋转 90°。
- ERM18 的 `50×20mm` 纸张按横向处理。

打印配置中的打印机名称和纸张名称必须与 Windows 驱动报告的名称完全一致。

## 故障排查

- `OpenSCManager 失败 5`：PowerShell 没有以管理员身份运行。
- 服务启动但打印失败：检查服务登录账户是否能手动打印测试页，检查远程打印机、打印机名称、纸张名称和 `tools\SumatraPDF.exe`。
- 登录 500：查看 `logs\auth-errors.log`，升级时不要覆盖生产 `appsettings.json`。
- 更新后页面不变：确认在生产机执行了 `update-production.ps1`，而不是只上传了临时包，并对浏览器进行强制刷新。

每次生产升级前必须备份 `data`。确认新版本运行正常后，再按维护策略清理旧备份。
