# 滴答清单 Sun-Panel 微应用

在 Sun-Panel V2 中查看、添加、编辑、完成和删除滴答清单（Dida365 国内版）任务，并提供导航页小部件。

## 功能

- 今天、所有未完成、收件箱和自定义清单视图
- 搜索标题、备注和标签
- 添加任务：清单、标题、备注、截止时间、全天、优先级
- 编辑任务标题、备注、截止时间和优先级
- 完成任务、二次确认删除
- 2×2、2×4、4×4、1×full 小部件
- 小部件可选择今天、收件箱或指定清单，并配置显示数量
- 浅色、深色模式和多语言文件
- 每 60 秒自动刷新主页面，每 120 秒刷新小部件

## 连接滴答清单

1. 打开 [滴答清单网页版](https://dida365.com/webapp/) 并登录。
2. 进入 `设置 > 账户 > API Token`，创建并复制个人 API Token。
3. 导入微应用后，把 Token 粘贴到主页面的连接页面。

Token 保存在 Sun-Panel 用户级数据节点 `ticktick.token`，未设为公开。网络请求只允许访问 `api.dida365.com`，Token 通过模板替换注入 `Authorization` 请求头。

## 开发

要求 Node.js >= 18.20。

```powershell
npm install
npm run dev
```

开发服务器默认运行在 `http://localhost:3000/`。在 Sun-Panel V2 的“导入开发版微应用”中填写入口地址：

```text
http://localhost:3000/src/main.js
```

修改组件代码后刷新 Sun-Panel 页面即可；修改 `config/` 下的配置文件后需要重新导入入口地址。

## 打包

```powershell
npm run pack
```

生产包输出到 `packages/sundida-dida-tasks-1.0.0.zip`，可在 Sun-Panel V2 中直接导入。

测试包：

```powershell
npm run pack:test
```

输出到 `packages/sundida-dida-tasks-test-1.0.0.zip`，微应用 ID 自动带 `-test` 后缀并开启调试。

## 验证

```powershell
npm run lint
npm run test:unit
```

UI 冒烟测试需要先启动开发服务器，并使用本机 Chrome 或 Edge：

```powershell
node tests/ui-smoke.mjs
```

如果浏览器不在默认路径，可设置 `CHROME_PATH`。测试覆盖主页面、认证、任务新增/编辑/完成/删除、设置页、搜索、移动端布局、小部件各尺寸和小部件配置页。

## 数据接口

应用调用 Dida365 Open API：

```text
https://api.dida365.com/open/v1
```

主要接口：

- `GET /project`
- `GET /project/{projectId}/data`
- `POST /task`
- `POST /task/{taskId}`
- `POST /project/{projectId}/task/{taskId}/complete`
- `DELETE /project/{projectId}/task/{taskId}`

详细请求格式参考 [Dida365 OpenAPI](https://developer.dida365.com/docs/index.html#/openapi)。
