// Call notes pass through the server locked. The key travels only in the part
// of the link after "#", which browsers never send to a server.
const url64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const bytes64 = (text) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
const random = (length) => url64(crypto.getRandomValues(new Uint8Array(length)));

/** `owner` proves who may collect the notes. It is never part of the link. */
export const newBox = () => ({ id: random(16), key: random(32), owner: random(32) });
export const linkFor = (box, origin) => `${origin}/call#${box.id}.${box.key}`;

export function fromLink(hash) {
  const [, id, key] = /^#([\w-]{22})\.([\w-]{43})$/.exec(hash) ?? [];
  return id ? { id, key } : null;
}

const keyOf = (box) => crypto.subtle.importKey("raw", bytes64(box.key), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function lock(box, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyOf(box), new TextEncoder().encode(JSON.stringify(value)));
  const sealed = new Uint8Array(12 + data.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(data), 12);
  let text = "";
  for (let i = 0; i < sealed.length; i += 3000) text += url64(sealed.subarray(i, i + 3000));
  return text;
}

export async function unlock(box, text) {
  const sealed = bytes64(text);
  const data = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.subarray(0, 12) }, await keyOf(box), sealed.subarray(12));
  return JSON.parse(new TextDecoder().decode(data));
}
