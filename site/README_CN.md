# Flagella Studio Offline

这是 Flagella Studio 的平板离线版。ZIP 解压、原图/mask 配对、绘制、自动保存和导出均在浏览器本地执行；不会把图像或标签上传到网站。

## 使用方式

将本目录部署到一个 HTTPS 静态网站（例如 GitHub Pages），在 iPad Safari/Android Chrome 打开一次并选择“添加到主屏幕”。本仓库配有 `.github/workflows/deploy-flagella-studio.yml`，成功推送后会自动只部署本目录。首次安装时需要网络下载网页程序；之后网页程序可离线启动。ZIP 和绘图数据由浏览器 IndexedDB 保存在本机。请先导出 ZIP 作为额外备份。

也可在电脑浏览器中直接打开 index.html 做基本操作测试；file:// 下浏览器可能不提供可靠的离线安装和持久存储，平板长期标注建议用 HTTPS 安装后的 PWA。

## 导入

- 推荐在“导入数据 ZIP”选择打包好的标注包。支持 images/masks、01_raw/04_original_mask 等目录；程序按文件名配对。
- 也可分别选择多个原图与多个 mask，最后点“加载所选原图和 mask”。支持 TIFF、PNG、JPG、BMP；TIFF 在浏览器内解码。
- 导入后会显示完整文件列表。点击行或左右箭头切图。图像保持原始宽高比；显示原 mask 可开关并调透明度。青色 mask 参考、红色 A、紫色 B，显示颜色不影响导出像素标签。

## 标注和保存

A、B 两条轨迹分开；画笔颜色、宽度、橡皮、撤销、清空、缩放和完成状态可用。每次画完一笔或修改状态就保存到本机 IndexedDB。恢复上次项目可按“恢复本机上次项目”。不要清理浏览器网站数据，否则会清除本机项目数据库；建议每完成一批就导出 ZIP。

导入栏里的“一键完成所有帧”会先显示数量并询问确认，仅标记 A、B 均留有笔迹且尚未完成的帧；跳过空白、单轨和已擦掉一根的帧。双轨有笔迹不代表画得准确，不确定的帧仍可用底栏按钮取消完成。

## 导出

导出 ZIP 只包括有绘制内容或标为完成的帧，保留原始文件名。masks/*_A_mask.png 和 *_B_mask.png 是背景 0、鞭毛 255 的二值 PNG；*_instances.png 为背景 0、A=1、B=2；另含透明中心线 PNG、标注 JSON 和 manifest.csv。原图和输入 mask 不会被覆盖。

## 随包依赖

- fflate 0.8.4，MIT License：用于本地 ZIP 导入/导出。
- UTIF.js 3.1.0，MIT License：用于本地 TIFF 解码。

依赖代码和许可证随本目录打包，运行时不请求 CDN。
