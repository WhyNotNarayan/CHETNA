require('dotenv').config();

const databaseUrl = process.env.DATABASE_URL || '';
const isSqlite = databaseUrl.startsWith('file:');
const PrismaClient = isSqlite
  ? require('../generated/sqlite-client').PrismaClient
  : require('@prisma/client').PrismaClient;

const prisma = new PrismaClient();

module.exports = prisma;
