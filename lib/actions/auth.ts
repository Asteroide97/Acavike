"use server";

import { compare, hash } from "bcrypt";
import { Prisma } from "@prisma/client";
import { createSession, destroySession } from "@/lib/auth";
import { logAuditEntry } from "@/lib/audit";
import { DATABASE_CONFIG_ERROR, DATABASE_ENABLED, DEMO_MODE } from "@/lib/config";
import { demoCredentials, demoCustomerUser, findDemoUserByEmail } from "@/lib/demo-data";
import { prisma } from "@/lib/prisma";
import { loginSchema, registerSchema } from "@/lib/validators";

type LoginActionResult =
  | { success: false; error: string }
  | { success: true; redirectTo: string };

type RegisterActionResult =
  | { success: false; error: string; fieldErrors?: Record<string, string[]> }
  | { success: true; redirectTo: string };

export async function loginAction(input: unknown): Promise<LoginActionResult> {
  const parsed = loginSchema.safeParse(input);

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "No fue posible validar el acceso.",
    };
  }

  const email = parsed.data.email.toLowerCase();

  if (DEMO_MODE) {
    const user = findDemoUserByEmail(email);
    const credentials = demoCredentials[email as keyof typeof demoCredentials];

    if (!user || !credentials || credentials.password !== parsed.data.password) {
      return { success: false, error: "Usa una credencial demo valida para iniciar sesion." };
    }

    await createSession({ id: user.id, role: user.role });
    return {
      success: true,
      redirectTo: user.role === "CUSTOMER" ? "/mi-cuenta" : "/admin",
    };
  }

  if (!DATABASE_ENABLED) {
    return {
      success: false,
      error: DATABASE_CONFIG_ERROR ?? "La base de datos no esta configurada.",
    };
  }

  const user = await prisma.user.findUnique({
    where: { email },
  });

  if (!user) {
    return { success: false, error: "No encontramos una cuenta con ese correo." };
  }

  const matches = await compare(parsed.data.password, user.passwordHash);
  if (!matches) {
    return { success: false, error: "La contrasena es incorrecta." };
  }

  await createSession({ id: user.id, role: user.role });
  await logAuditEntry({
    userId: user.id,
    action: "LOGIN",
    entity: "user",
    entityId: user.id,
  });

  return {
    success: true,
    redirectTo: user.role === "CUSTOMER" ? "/mi-cuenta" : "/admin",
  };
}

export async function registerAction(input: unknown): Promise<RegisterActionResult> {
  const parsed = registerSchema.safeParse(input);

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? "No fue posible crear la cuenta.",
      fieldErrors: parsed.error.flatten().fieldErrors,
    };
  }

  if (DEMO_MODE) {
    await createSession({ id: demoCustomerUser.id, role: demoCustomerUser.role });
    return {
      success: true,
      redirectTo: "/mi-cuenta",
    };
  }

  if (!DATABASE_ENABLED) {
    return {
      success: false,
      error: DATABASE_CONFIG_ERROR ?? "La base de datos no esta configurada.",
    };
  }

  const email = parsed.data.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    return {
      success: false,
      error: "Ya existe una cuenta con ese correo. Inicia sesion para continuar.",
      fieldErrors: { email: ["Ya existe una cuenta con este correo."] },
    };
  }

  const passwordHash = await hash(parsed.data.password, 10);

  try {
  const previousCustomer = await prisma.customer.findUnique({ where: { email }, select: { id: true } });
  if (previousCustomer) return { success: false, error: "Este correo tiene operaciones previas. Contacta a soporte para vincularlo de forma segura.", fieldErrors: { email: ["Contacta a soporte para recuperar o vincular este correo."] } };
  const user = await prisma.$transaction(async tx => {
  const created = await tx.user.create({
    data: {
      name: parsed.data.name,
      email,
      passwordHash,
      role: "CUSTOMER",
      customer: {
        create: {
          name: parsed.data.name,
          companyName: parsed.data.companyName,
          email,
          phone: parsed.data.phone,
        },
      },
    },
  });
  await tx.auditLog.create({ data: {
    userId: created.id,
    action: "REGISTER",
    entity: "user",
    entityId: created.id,
    metadata: { termsAccepted: true, privacyAccepted: true, source: "registration" },
  } });
  return created;
  });

  await createSession({ id: user.id, role: user.role });

  return {
    success: true,
    redirectTo: "/mi-cuenta",
  };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { success: false, error: "Este correo ya está registrado.", fieldErrors: { email: ["Este correo ya está registrado."] } };
    return { success: false, error: "No fue posible crear la cuenta. Tus datos siguen en el formulario; vuelve a intentarlo." };
  }
}

export async function logoutAction() {
  await destroySession();
}
