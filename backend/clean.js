require('dotenv').config();
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();

async function clean() {
  await prisma.user.deleteMany({});
  console.log('Database Users Cleared!');
}

clean()
  .catch(e => console.error(e))
  .finally(() => prisma.$disconnect());
