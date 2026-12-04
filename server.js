const express = require("express");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const ASSETS = path.join(__dirname, "assets", "www");

app.get("/", (_req, res) => res.redirect(302, "/client/standalone.html"));

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    gameAssetsPresent: fs.existsSync(path.join(ASSETS, "client", "standalone.html"))
  });
});

if (fs.existsSync(ASSETS)) {
  app.use(express.static(ASSETS));
}

app.use((_req, res) => {
  const client = path.join(ASSETS, "client", "standalone.html");
  if (fs.existsSync(client)) return res.sendFile(client);
  res.status(503).type("html").send(`<!doctype html>
<html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PVTK Browser</title><body style="font:16px Arial;max-width:720px;margin:48px auto;padding:0 18px;background:#10131b;color:#f3f4f6">
<h1>Phong Vân Kỳ Ảo – máy chủ đã chạy</h1>
<p>Dịch vụ web đã được triển khai, nhưng dữ liệu client của game chưa được đưa lên máy chủ.</p>
<p>Cần bổ sung thư mục <code>assets/www</code> đã giải nén từ APK, trong đó phải có <code>client/standalone.html</code>.</p>
<p>Đây mới là bước chuẩn bị hosting; chưa có multiplayer.</p>
</body></html>`);
});

app.listen(PORT, "0.0.0.0", () => console.log(`PVTK web server listening on port ${PORT}`));
