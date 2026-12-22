# 外部打印接口

本功能不会改变现有模板的编辑、预览和手工打印。外部系统（ERP、PDA、插件等）使用模板内容，将双大括号字段替换为提交的数据，然后根据“打印通道编码”选择模板和打印配置并加入现有打印队列。

## 配置步骤

以下接口需要先登录管理员账号，并携带浏览器 Cookie。

1. 创建外部调用方：

    POST /api/integrations/clients
    Content-Type: application/json

    {"name":"仓库 PDA"}

响应中的 apiKey 只显示这一次，应保存到调用方的安全配置中。管理员可以在列表中重置 Key，重置后旧 Key 立即失效。

2. 配置打印通道：

    POST /api/integrations/routes
    Content-Type: application/json

    {
      "channelCode": "WH_A_SHIPPING",
      "warehouseCode": "WH_A",
      "templateId": 12,
      "printerProfileId": 3
    }

通道编码是外部调用时的唯一标识，直接决定使用哪个模板和打印配置。仓库代码为可选的内部备注字段。

## 外部系统发起打印

    POST /api/integrations/print
    X-WebLabel-Api-Key: wl_...
    Content-Type: application/json

    {
      "printChannelCode": "WH_A_SHIPPING",
      "copies": 1,
      "data": {
        "orderNo": "SO20261012001",
        "productName": "测试商品",
        "trackingNumber": "YT123456789"
      }
    }

模板中的文本、条码值等字符串可以使用：

    {{orderNo}}
    {{productName}}
    {{trackingNumber}}

接口返回 202 Accepted 和打印任务编号。打印由现有 Windows 打印队列异步完成，调用方不需要等待 SumatraPDF 退出。

旧版调用方式 `templateId + warehouseCode` 仍然兼容，但新接入建议只使用 `printChannelCode`。

## 第一版边界

- 支持文本、多行文本、矩形、椭圆、线条、条码和普通图片数据；
- 动态文字和条码在服务端生成 PDF，仍然是矢量输出；
- PDF 导入素材暂不参与服务端动态渲染，包含这类组件的模板应继续使用网页端手工打印；
- 字段缺失时替换为空字符串；
- API Key 仅保存哈希，停用调用方后立即失效。
