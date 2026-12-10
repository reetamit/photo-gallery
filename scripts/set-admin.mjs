import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function hashCredentialsNode(userId, password, salt) {
  const input = `${salt}:${userId.trim()}:${password}`;
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function writeAdminConfig(rootDir, userId, password, isDefault = false) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = hashCredentialsNode(userId, password, salt);
  const config = {
    salt,
    hash,
    hint: isDefault ? 'Run npm run set-admin to change.' : 'Custom admin credentials configured.',
    isDefault,
  };
  fs.writeFileSync(path.join(rootDir, 'admin-config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  return config;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [, , userId, password] = process.argv;
  if (!userId || !password) {
    console.error('Usage: node scripts/set-admin.mjs <userId> <password>');
    process.exit(1);
  }
  writeAdminConfig(process.cwd(), userId, password, false);
  console.log(`Updated admin-config.json for admin user "${userId}".`);
}
