import "dotenv/config";
import "reflect-metadata";
import { container } from "tsyringe";
import App from "./app";
import { PrismaService } from "./modules/prisma/prisma.service";

async function verifyProductionDatabase(): Promise<void> {
  if (process.env.NODE_ENV !== "production") return;

  if (process.env.DATABASE_RUNTIME_ROLE !== "catha_runtime") {
    throw new Error("Invalid production database runtime configuration.");
  }

  const prisma = container.resolve(PrismaService);

  const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
    SELECT (
      current_database() = 'erp_catha'
      AND current_schema() = 'public'
      AND session_user = 'catha_runtime'
      AND current_user = 'catha_runtime'
      AND EXISTS (
        SELECT 1
        FROM pg_roles
        WHERE rolname = current_user
          AND rolcanlogin
          AND NOT rolsuper
          AND NOT rolcreaterole
          AND NOT rolcreatedb
          AND NOT rolreplication
          AND NOT rolbypassrls
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_auth_members m
        JOIN pg_roles r ON r.oid = m.member
        WHERE r.rolname = current_user
      )
      AND NOT has_database_privilege(
        current_user, current_database(), 'CREATE'
      )
      AND has_schema_privilege(
        current_user, 'public', 'USAGE'
      )
      AND NOT has_schema_privilege(
        current_user, 'public', 'CREATE'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_roles r ON r.oid = c.relowner
        WHERE n.nspname = 'public'
          AND r.rolname = current_user
      )
    ) AS ok
  `;

  if (rows[0]?.ok !== true) {
    throw new Error("Production database security verification failed.");
  }

  console.log("[SECURITY] Production database runtime verified.");
}

const main = async () => {
  await verifyProductionDatabase();

  const app = new App();
  await app.start();
};

main().catch(() => {
  console.error(
    "[SECURITY] Backend startup failed. Check database runtime configuration.",
  );

  process.exit(1);
});
