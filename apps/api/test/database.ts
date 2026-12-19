const admin = new URL(process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://kontabilist:kontabilist@localhost:5432/postgres');
export const maintenanceUrl = admin.href;
admin.pathname = '/kontabilist_test';
export const testAdminUrl = admin.href;
admin.username = 'kontabilist_app';
admin.password = 'kontabilist_app';
export const testAppUrl = admin.href;
