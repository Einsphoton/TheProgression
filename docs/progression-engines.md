# 连接 YuE2

[yue2.cpp](https://github.com/ServeurpersoCom/yue2.cpp) 可在 macOS 或 Windows 上运行。按照该项目的说明编译 `yue-server`，从[模型仓库](https://huggingface.co/Serveurperso/YuE2-GGUF)下载任意一个 YuE2-3B GGUF 和 YuE2-Vae-F32 GGUF。音乐生成只需要这两个文件。

```sh
./build/yue-server --host 127.0.0.1 --port 8087 --model models/YuE2-3B-Q5_K_M.gguf --vae models/YuE2-Vae-F32.gguf
```

Windows 使用同样的参数运行编译生成的 `yue-server.exe`。启动后，在「设置 → AI 引擎 → 外部音乐引擎」填入 `http://127.0.0.1:8087`，点击「保存并检查」，然后在「创作音乐 → 模型」选 YuE2。桌面安装包和 yue2.cpp 权重分别下载。

## 自定义 YuE2 服务协议

如果已经部署了自己的 YuE2 服务，可使用以下兼容协议。

| 请求 | 响应 |
| --- | --- |
| `GET /health` | JSON 对象 `{"model":"yue2","ready":true}` |
| `POST /jobs` | JSON 对象 `{"id":"job-id"}`。接收 `prompt`、`lyrics`、`instrumental`、`duration`（秒）和 `seed` |
| `GET /jobs/{id}` | JSON 对象，`status` 为 `queued`、`running`、`done`、`error` 或 `cancelled`。可带整数 `progress`、实际 `seed` 和出错时的 `error` |
| `GET /jobs/{id}/audio` | 任务完成后的 WAV 文件内容 |
| `POST /jobs/{id}/cancel` | 停止排队或在运行的任务 |

客户端接受字母数字、下划线和连字号组成的任务 ID。模型可以按自身能力调整长度，素材库使用返回音频的实际时长。将服务绑定到本机，或在你信任的网络中连接。生成请求会包含你输入的描述和歌词。
