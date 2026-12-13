# YuE2 服务连接协议

The Progression 在设置里保存服务 URL，服务需要自行提供 YuE2 推理。此协议定义桌面客户端的桥接端点。

| 请求 | 响应 |
| --- | --- |
| `GET /health` | JSON 对象 `{"model":"yue2","ready":true}` |
| `POST /jobs` | JSON 对象 `{"id":"job-id"}`。接收 `prompt`、`lyrics`、`instrumental`、`duration`（秒）和 `seed` |
| `GET /jobs/{id}` | JSON 对象，`status` 为 `queued`、`running`、`done`、`error` 或 `cancelled`。可带整数 `progress`、实际 `seed` 和出错时的 `error` |
| `GET /jobs/{id}/audio` | 任务完成后的 WAV 文件内容 |
| `POST /jobs/{id}/cancel` | 停止排队或在运行的任务 |

客户端接受字母数字、下划线和连字号组成的任务 ID。模型可以按自身能力调整长度，素材库使用返回音频的实际时长。将服务绑定到本机，或在你信任的网络中连接。生成请求会包含你输入的描述和歌词。
