import "dotenv/config";
import argon2 from "argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required to run the seed");
}

const adapter = new PrismaPg({ connectionString: databaseUrl, max: 2 });
const prisma = new PrismaClient({ adapter });

const permissionDefinitions = [
  ["users:read", "View users"],
  ["users:write", "Create and update users"],
  ["users:deactivate", "Deactivate users"],
  ["teams:read", "View teams"],
  ["teams:write", "Manage teams"],
  ["leads:read:all", "View all leads"],
  ["leads:read:assigned", "View assigned leads"],
  ["leads:write", "Create and update leads"],
  ["leads:assign", "Assign leads"],
  ["calls:read:all", "View all call records"],
  ["calls:read:own", "View own call records"],
  ["calls:write", "Create call records"],
  ["followups:read:all", "View all follow-ups"],
  ["followups:read:own", "View own follow-ups"],
  ["followups:write", "Manage follow-ups"],
  ["orders:read:all", "View all orders"],
  ["orders:read:own", "View own orders"],
  ["orders:write", "Create and update orders"],
  ["reports:read", "View reports"],
  ["settings:write", "Manage CRM settings"]
] as const;

async function main() {
  const adminEmail = process.env.ADMIN_EMAIL?.toLowerCase().trim();
  const adminPassword = process.env.ADMIN_PASSWORD;
  const adminName = process.env.ADMIN_NAME?.trim() || "Herbal Ved Admin";

  if (!adminEmail || !adminPassword) {
    throw new Error("Set ADMIN_EMAIL and ADMIN_PASSWORD before running the seed");
  }

  const adminRole = await prisma.role.upsert({
    where: { name: "ADMIN" },
    update: { description: "Full access to Herbal Ved CRM" },
    create: { name: "ADMIN", description: "Full access to Herbal Ved CRM" }
  });

  const telecallerRole = await prisma.role.upsert({
    where: { name: "TELECALLER" },
    update: { description: "Manage assigned leads, calls and follow-ups" },
    create: { name: "TELECALLER", description: "Manage assigned leads, calls and follow-ups" }
  });

  await prisma.role.upsert({
    where: { name: "MANAGER" },
    update: { description: "Manage team operations" },
    create: { name: "MANAGER", description: "Manage team operations" }
  });

  for (const [key, description] of permissionDefinitions) {
    await prisma.permission.upsert({
      where: { key },
      update: { description },
      create: { key, description }
    });
  }

  const allPermissions = await prisma.permission.findMany();
  await prisma.rolePermission.createMany({
    data: allPermissions.map((permission) => ({
      roleId: adminRole.id,
      permissionId: permission.id
    })),
    skipDuplicates: true
  });

  const telecallerPermissionKeys = [
    "leads:read:assigned",
    "leads:write",
    "calls:read:own",
    "calls:write",
    "followups:read:own",
    "followups:write",
    "orders:read:own",
    "orders:write"
  ];
  const managerPermissionKeys = [
    "users:read",
    "leads:read:all",
    "leads:write",
    "leads:assign",
    "calls:read:all",
    "calls:write",
    "followups:read:all",
    "followups:write",
    "orders:read:all",
    "orders:write",
    "reports:read"
  ];

  const telecallerPermissions = allPermissions.filter((p) =>
    telecallerPermissionKeys.includes(p.key)
  );

  await prisma.rolePermission.createMany({
    data: telecallerPermissions.map((permission) => ({
      roleId: telecallerRole.id,
      permissionId: permission.id
    })),
    skipDuplicates: true
  });

  const managerRole = await prisma.role.findUniqueOrThrow({ where: { name: "MANAGER" } });
  const managerPermissions = allPermissions.filter((permission) =>
    managerPermissionKeys.includes(permission.key)
  );
  await prisma.rolePermission.createMany({
    data: managerPermissions.map((permission) => ({
      roleId: managerRole.id,
      permissionId: permission.id
    })),
    skipDuplicates: true
  });

  const passwordHash = await argon2.hash(adminPassword, {
    type: argon2.argon2id
  });

  await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: adminName,
      passwordHash,
      roleId: adminRole.id,
      status: "ACTIVE"
    },
    create: {
      name: adminName,
      email: adminEmail,
      passwordHash,
      roleId: adminRole.id
    }
  });

  console.log(`Seed completed. Admin account: ${adminEmail}`);
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
