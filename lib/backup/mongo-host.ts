/**
 * M10/B3: the host list of a MongoDB URI WITHOUT credentials, database or options (for backup manifests and
 * restore reports): "mongodb+srv://user:pass@cluster0.x.mongodb.net/roby?retryWrites=true" → "cluster0.x.mongodb.net",
 * "mongodb://u:p@a:27017,b:27017/roby?replicaSet=rs0" → "a:27017,b:27017". Pure.
 */
export function mongoHostWithoutCredentials(uri: string): string {
  const match = /^mongodb(?:\+srv)?:\/\/([^/?#]*)/i.exec(uri.trim());
  if (!match) return "unknown";
  const authority = match[1];
  const hosts = authority.slice(authority.lastIndexOf("@") + 1);
  return hosts || "unknown";
}
