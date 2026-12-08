import { Injectable } from '@nestjs/common';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Ruajtja e skedarëve të bashkëngjitur në disk, nën `ATTACHMENTS_DIR` (parazgjedhur ./storage/attachments).
 * Çelësi është `<biznesi>/<sha256[0..2]>/<sha256>`: i njëjti skedar i të njëjtit biznes ruhet një herë.
 * Skedarët nuk janë në kopjen e bazës (pg_dump): dosja duhet përfshirë në kopjet rezervë.
 */
@Injectable()
export class AttachmentStorage {
  private root() {
    return resolve(process.env.ATTACHMENTS_DIR ?? join(process.cwd(), 'storage', 'attachments'));
  }

  private path(key: string) {
    if (!/^[0-9a-f-]{36}\/[0-9a-f]{2}\/[0-9a-f]{64}$/.test(key)) throw new Error('Çelës i pavlefshëm');
    const p = resolve(this.root(), key);
    if (!p.startsWith(this.root() + sep)) throw new Error('Çelës i pavlefshëm');
    return p;
  }

  key(businessId: string, sha256: string) {
    return `${businessId}/${sha256.slice(0, 2)}/${sha256}`;
  }

  async put(key: string, body: Buffer) {
    const p = this.path(key);
    if (await stat(p).then(() => true, () => false)) return;
    await mkdir(dirname(p), { recursive: true });
    const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, body, { mode: 0o640 });
    await rename(tmp, p);
  }

  get(key: string) {
    return readFile(this.path(key));
  }

  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
}
