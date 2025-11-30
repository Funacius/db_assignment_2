const sql = require('mssql');
require('dotenv').config();

const config = {
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  server: process.env.DB_SERVER,
  database: process.env.DB_NAME,
  port: Number(process.env.DB_PORT) || 1433,
  options: {
    encrypt: false,              // dùng local nên tắt encrypt
    trustServerCertificate: true // tránh lỗi certificate
  }
};

async function getPool() {
  if (!global.connectionPool) {
    global.connectionPool = await sql.connect(config);
  }
  return global.connectionPool;
}

module.exports = { sql, getPool };