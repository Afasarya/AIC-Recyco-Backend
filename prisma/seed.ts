import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  console.log('🌱 Starting database seeding...');

  // Create test users
  const hashedPassword = await bcrypt.hash('password123', 12);

  const testUsers = [
    {
      email: 'admin@recyco.com',
      password: hashedPassword,
      name: 'Recyco Admin',
      phone: '+628123456789',
      provider: 'local' as const,
      points: 1000,
      level: 5,
      streakDays: 30,
      isVerified: true
    },
    {
      email: 'user@recyco.com',
      password: hashedPassword,
      name: 'Test User',
      phone: '+628987654321',
      provider: 'local' as const,
      points: 250,
      level: 2,
      streakDays: 7,
      isVerified: true
    }
  ];

  for (const userData of testUsers) {
    const existingUser = await prisma.user.findUnique({
      where: { email: userData.email }
    });

    if (!existingUser) {
      await prisma.user.create({
        data: userData
      });
      console.log(`✅ Created user: ${userData.email}`);
    } else {
      console.log(`⏭️  User already exists: ${userData.email}`);
    }
  }

  console.log('✅ Database seeding completed!');
}

main()
  .catch((e) => {
    console.error('❌ Error during seeding:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });