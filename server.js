const express = require("express");
const fs = require("fs");
const path = require("path");
const adminApi = require("./src/services/admin-api");

const app = express();
const buildDirectory = path.join(__dirname, "build");
const indexFile = path.join(buildDirectory, "index.html");

app.disable("x-powered-by");
app.use(adminApi);
app.use("/api", (req, res) => {
  res.status(404).json({
    error: "API route not found.",
    code: "API_NOT_FOUND",
  });
});
app.use(express.static(buildDirectory));

app.use((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(404).send("Not found.");
  }
  if (!fs.existsSync(indexFile)) {
    return res
      .status(503)
      .type("text/plain")
      .send("Frontend build is missing. Run npm run build before starting AIMS.");
  }
  res.sendFile(indexFile);
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status =
    Number.isInteger(error.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500;
  if (req.path === "/api" || req.path.startsWith("/api/")) {
    return res.status(status).json({
      error:
        status < 500
          ? "The request could not be processed."
          : "An internal server error occurred.",
      code: status < 500 ? "INVALID_REQUEST" : "INTERNAL_ERROR",
    });
  }
  res.status(status).send(status < 500 ? "Bad request." : "Server error.");
});

if (require.main === module) {
  const port = Number(process.env.PORT) || 3001;
  app.listen(port, () => {
    console.log(`AIMS application running on http://localhost:${port}`);
    console.log("Frontend and backend API available through the same server.");
  });
}

module.exports = app;
