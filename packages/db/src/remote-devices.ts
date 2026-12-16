import { getDb } from "./provider";
import { startRetryableTransaction } from "./transaction";

// Enough for every desktop and phone a person keeps, plus the keys of reinstalled apps until
// they age out: publishing past the limit forgets the device seen longest ago.
export const REMOTE_DEVICE_LIMIT = 32;
export const REMOTE_DEVICE_NAME_LIMIT = 100;

// The name the account shows for a device: its rename while set, otherwise the one the device sent.
export function remoteDeviceDisplayName(
  device: Pick<RemoteDeviceRecord, "name" | "customName">,
): string {
  return device.customName ?? device.name;
}

export function normalizeRemoteDeviceName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!name || name.length > REMOTE_DEVICE_NAME_LIMIT || /\p{Cc}/u.test(name)) return null;
  return name;
}

export type RemoteDeviceRecord = {
  fingerprint: string;
  publicKey: string;
  role: string;
  name: string;
  customName: string | null;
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
  customName: true,
  platform: true,
  version: true,
  createdAt: true,
  lastSeenAt: true,
} as const;

export async function listRemoteDevices(userId: string): Promise<RemoteDeviceRecord[]> {
  const db = await getDb();
  const devices = await db.remoteDevice.findMany({ where: { userId }, select: SELECT });
  return devices
    .map((device) => ({ ...device, name: remoteDeviceDisplayName(device) }))
    .sort((left, right) => right.lastSeenAt.getTime() - left.lastSeenAt.getTime());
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

// Renaming keeps the device's own name in `name`, so later connects update the hardware/OS labels
// without replacing the account's choice.
export async function renameRemoteDevice(
  userId: string,
  fingerprint: string,
  name: string,
): Promise<RemoteDeviceRecord | null> {
  return await startRetryableTransaction(async (tx) => {
    const known = await tx.remoteDevice.findUnique({
      where: { userId_fingerprint: { userId, fingerprint } },
      select: { fingerprint: true },
    });
    if (!known) return null;
    return await tx.remoteDevice.update({
      where: { userId_fingerprint: { userId, fingerprint } },
      data: { customName: name },
      select: SELECT,
    });
  });
}
