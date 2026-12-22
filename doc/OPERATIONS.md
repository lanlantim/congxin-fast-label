# CongxinFastLabel 运行与更新注意事项

## 安装和移除 Windows 服务

将完整 Windows ZIP 解压到固定目录（例如 `C:\CongxinFastLabel`）。不要把服务放在其他普通用户可修改的共享目录。若已双击运行 `CongxinFastLabel.exe`，先关闭控制台，避免占用端口 `57081`。

- 双击 `install-service.cmd` 并批准管理员提示：注册 `CongxinFastLabel`，启动并设置开机自启。
- 双击 `uninstall-service.cmd` 并批准管理员提示：停止并注销服务，保留程序目录、配置和数据。
- 在 `services.msc` 查找 **Congxin Fast Label**，或在管理员 PowerShell 运行 `Get-Service CongxinFastLabel`。仅暂停测试可运行 `Stop-Service CongxinFastLabel`，无需卸载。

首次在服务所在电脑打开 `http://localhost:57081` 设置管理员密码，不需要给服务写入密码配置。服务默认使用 Windows 的 `Local Service` 账户；脚本为其授予程序读取权限以及 `data` 和 `logs` 写入权限。若修改了数据目录，需为实际目录配置对应权限。

## 远程共享打印机

`Local Service` 通常无法使用你个人账号安装的远程共享打印机。需要访问共享打印机时，请用有权限的专用 Windows 账号运行服务。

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
