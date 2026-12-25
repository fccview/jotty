import { BlockList, isIP } from "net";
import { CONNECTION_HEADER, FORWARDED_HEADER, REAL_IP_HEADER } from "@/app/_consts/sign-in-limit";

type HeaderReader = Pick<Headers, "get">;

export interface Caller {
  address: string;
  trail: string[];
}

const PRIVATE_IPV4: [string, number][] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
];
const PRIVATE_IPV6: [string, number][] = [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
];
const IPV6_GROUPS = 8;
const HOUSEHOLD_GROUPS = 4;
const MAX_HOPS = 8;
const MAPPED_PREFIX = "0:0:0:0:0:ffff";
const BRACKETED = /^\[([^\]]+)\](?::\d+)?$/;
const IPV4_WITH_PORT = /^([\d.]+):\d+$/;

const _backyard = new BlockList();
PRIVATE_IPV4.forEach(([net, bits]) => _backyard.addSubnet(net, bits, "ipv4"));
PRIVATE_IPV6.forEach(([net, bits]) => _backyard.addSubnet(net, bits, "ipv6"));

const _bare = (raw: string): string => {
  const entry = raw.trim();
  const address = BRACKETED.exec(entry)?.[1] ?? IPV4_WITH_PORT.exec(entry)?.[1] ?? entry;
  return address.split("%")[0];
};

const _groups = (address: string): string[] => {
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  return [...left, ...Array(IPV6_GROUPS - left.length - right.length).fill("0"), ...right];
};

const _unmapped = (address: string): string => {
  const groups = _groups(address);
  if (groups.slice(0, -2).join(":") !== MAPPED_PREFIX) return address;

  return groups
    .slice(-2)
    .map((group) => parseInt(group, 16))
    .flatMap((pair) => [pair >> 8, pair & 255])
    .join(".");
};

const _addressIn = (raw: string): string | null => {
  const address = _bare(raw);
  const family = isIP(address);
  if (!family) return null;
  return family === 6 ? _unmapped(address) : address;
};

const _isPublic = (address: string): boolean =>
  !_backyard.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

const _walkBack = (list: string | null): Caller | null => {
  const trail: string[] = [];
  for (const entry of (list ?? "").split(",").reverse()) {
    const address = _addressIn(entry);
    if (!address) return null;
    if (_isPublic(address)) return { address, trail: trail.slice(0, MAX_HOPS) };
    trail.push(address);
  }
  return null;
};

export const findCaller = (headers: HeaderReader, namedHeader: string): Caller | null => {
  const connection = globalThis.__jottyStampsConnections
    ? _addressIn(headers.get(CONNECTION_HEADER) ?? "")
    : null;
  const named = namedHeader ? _walkBack(headers.get(namedHeader)) : null;
  if (!connection) return named;
  if (!named && _isPublic(connection)) return { address: connection, trail: [] };

  const caller = named ?? _walkBack(headers.get(FORWARDED_HEADER));
  return caller && { ...caller, trail: [...caller.trail, connection] };
};

export const householdOf = (address: string): string =>
  isIP(address) === 6 ? `${_groups(address).slice(0, HOUSEHOLD_GROUPS).join(":")}::` : address;

export const statedAddress = (headers: HeaderReader): string =>
  headers.get(FORWARDED_HEADER) || headers.get(REAL_IP_HEADER) || "Unknown";
