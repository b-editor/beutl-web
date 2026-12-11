import { getDb } from "./provider";
import { startRetryableTransaction } from "./transaction";

// Enough for every desktop and phone a person keeps, plus the keys of reinstalled apps until
// they age out: publishing past the limit forgets the device seen longest ago.
export const REMOTE_DEVICE_LIMIT = 32;

export type RemoteDeviceRecord = {
  fingerprint: string;
  publicKey: string;
  role: string;
  name: string;
  platform: string;
  version: string;
  createdAt: Date;
  lastSeenAt: Date;
};

export type RemoteDevicePublication = {
  fingerprint: string;
  publicKey: string;
  role: string;
  name: string;
  platform: string;
  version: string;
};

const SELECT = {
  fingerprint: true,
  publicKey: true,
  role: true,
  name: true,
  platform: true,
  version: true,
  createdAt: true,
  lastSeenAt: true,
} as const;

export async function listRemoteDevices(userId: string): Promise<RemoteDeviceRecord[]> {
  const db = await getDb();
  const devices = await db.remoteDevice.findMany({ where: { userId }, select: SELECT });
  return devices.sort((left, right) => right.lastSeenAt.getTime() - left.lastSeenAt.getTime());
}

// Records the device as seen now, with its current labels. The fingerprint is derived from the
// key, so a known fingerprint always comes with the same key.
export async function publishRemoteDevice(
  userId: string,
  device: RemoteDevicePublication,
): Promise<RemoteDeviceRecord> {
  return await startRetryableTransaction(async (tx) => {
    const lastSeenAt = new Date();
    const { fingerprint, publicKey, role, name, platform, version } = device;
    const known = await tx.remoteDevice.findUnique({
      where: { userId_fingerprint: { userId, fingerprint } },
      select: { fingerprint: true },
    });
    if (known) {
      return await tx.remoteDevice.update({
        where: { userId_fingerprint: { userId, fingerprint } },
        data: { role, name, platform, version, lastSeenAt },
        select: SELECT,
      });
    }
    const others = await tx.remoteDevice.findMany({
      where: { userId },
      select: { fingerprint: true, lastSeenAt: true },
    });
    const stale = others
      .sort((left, right) => left.lastSeenAt.getTime() - right.lastSeenAt.getTime())
      .slice(0, Math.max(0, others.length - REMOTE_DEVICE_LIMIT + 1))
      .map((other) => other.fingerprint);
    if (stale.length > 0)
      await tx.remoteDevice.deleteMany({ where: { userId, fingerprint: { in: stale } } });
    return await tx.remoteDevice.create({
      data: { userId, fingerprint, publicKey, role, name, platform, version, lastSeenAt },
      select: SELECT,
    });
  });
}

export async function deleteRemoteDevice(userId: string, fingerprint: string): Promise<boolean> {
  const db = await getDb();
  const deleted = await db.remoteDevice.deleteMany({ where: { userId, fingerprint } });
  return deleted.count > 0;
}
