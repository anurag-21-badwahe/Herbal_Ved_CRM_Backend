import argon2 from "argon2";
import { prisma } from "../../lib/prisma.js";
import { createAccessToken, createRefreshToken, hashRefreshToken, REFRESH_TOKEN_TTL_MS } from "./auth.tokens.js";
import type { LoginInput } from "./auth.schemas.js";

const userSelect = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: {
    select: {
      name: true,
      permissions: { select: { permission: { select: { key: true } } } }
    }
  }
} as const;

function toPublicUser(user: {
  id: string; name: string; email: string; phone: string | null;
  role: { name: string; permissions: { permission: { key: string } }[] }
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role.name,
    permissions: user.role.permissions.map((item) => item.permission.key)
  };
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...userSelect, passwordHash: true, status: true }
  });

  const passwordMatches = user
    ? await argon2.verify(user.passwordHash, input.password).catch(() => false)
    : false;

  if (!user || !passwordMatches || user.status !== "ACTIVE") {
    throw Object.assign(new Error("Invalid email or password"), { statusCode: 401 });
  }

  const refreshToken = createRefreshToken();
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    prisma.refreshToken.create({
      data: {
        tokenHash: hashRefreshToken(refreshToken),
        userId: user.id,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
      }
    })
  ]);

  return { accessToken: createAccessToken(user.id), refreshToken, user: toPublicUser(user) };
}

export async function refreshSession(currentToken: string) {
  const currentHash = hashRefreshToken(currentToken);
  const newToken = createRefreshToken();
  const now = new Date();

  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.refreshToken.findUnique({
      where: { tokenHash: currentHash },
      include: { user: { select: { id: true, status: true } } }
    });

    if (!existing || existing.revokedAt || existing.expiresAt <= now || existing.user.status !== "ACTIVE") {
      return null;
    }

    const revoked = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: now }
    });
    if (revoked.count !== 1) return null;

    await tx.refreshToken.create({
      data: {
        tokenHash: hashRefreshToken(newToken),
        userId: existing.userId,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_MS)
      }
    });

    return existing.userId;
  });

  if (!result) return null;
  return { accessToken: createAccessToken(result), refreshToken: newToken };
}

export async function logout(refreshToken?: string) {
  if (!refreshToken) return;
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() }
  });
}

export async function getCurrentUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: userSelect });
  return user ? toPublicUser(user) : null;
}
