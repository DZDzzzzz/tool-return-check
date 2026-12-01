# 归位了吗？

《人工智能基础与应用》课程项目。两格版核验 A 格剪刀和 B 格螺丝刀。上传整板照片，对齐纸边和分隔线，再点击「核验工具」。

## 在线使用

[打开作品](https://dzdzzzzz.github.io/tool-return-check/)

三张网页示例均为 AI 生成图。图片在浏览器里预处理，模型在浏览器端完成推理。

## 本地运行

在仓库根目录执行 `python -m http.server 8765 --bind 127.0.0.1`，再访问 [本机网页](http://127.0.0.1:8765/)。

`app.js` 实现上传、分格、识别与位置核验。`model/` 是从 Teachable Machine 导出的三分类模型。`vendor/` 内含 TensorFlow.js 1.7.4 及 Apache 2.0 许可文本。