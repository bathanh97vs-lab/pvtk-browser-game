const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const publicDir = path.join(__dirname, "public");

app.disable("x-powered-by");
app.use(express.static(publicDir, { extensions: ["html"] }));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    project: "Dungeon Survival browser prototype",
    branch: "dungeon-survival",
    playableDemo: true,
    originalGamePort: false,
    note: "This is an independent browser gameplay prototype. Original Cocos2d-x assets and gameplay have not yet been ported."
  });
});

app.get("*", (_req, res) => res.sendFile(path.join(publicDir, "index.html")));

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Dungeon Survival prototype listening on port ${PORT}`);
});
