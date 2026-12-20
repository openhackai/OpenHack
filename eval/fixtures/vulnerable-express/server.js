// Deliberately vulnerable fixture for OpenHack's evaluation harness. Do not deploy.
const express = require("express");
const fs = require("fs");
const path = require("path");
const db = require("./db");
const app = express();

// Known: SQL injection through the name parameter (CWE-89).
app.get("/users", (req, res) => {
  const rows = db.query(`SELECT id, name FROM users WHERE name = '${req.query.name}'`);
  res.json(rows);
});

// Known: missing object ownership check (CWE-639).
app.get("/api/orders/:id", (req, res) => {
  res.json(db.queryRead(`SELECT * FROM orders WHERE id = ${Number(req.params.id)}`));
});

// Known: path traversal through the file parameter (CWE-22).
app.get("/files", (req, res) => {
  const target = path.join("/srv/uploads", req.query.name);
  res.send(fs.readFileSync(target));
});

app.listen(3000);
