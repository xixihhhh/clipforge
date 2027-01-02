/** Keep relay route selection in the existing persisted endpoint setting. Fragments are
 * local configuration only: they are never sent to the server. Explicit allowlists
 * prevent the status or content path from changing the configured relay's origin.
 */
export function openAIRelayPaths(raw: string) {
  const hashAt = raw.indexOf("#");
  const endpoint = hashAt === -1 ? raw : raw.slice(0, hashAt);
  const params = new URLSearchParams(hashAt === -1 ? "" : raw.slice(hashAt + 1));
  const explicit = params.has("video-status") || params.has("video-content");
  if (!explicit) return { endpoint, status: "/videos/{id}", content: "/videos/{id}/content", fragment: "" };
  const status = params.get("video-status") ?? "/videos/{id}";
  const content = params.get("video-content") ?? status + "/content";
  if ([...params.keys()].some(key => key !== "video-status" && key !== "video-content") ||
      params.getAll("video-status").length > 1 || params.getAll("video-content").length > 1 ||
      !["/videos/{id}", "/video/generations/{id}"].includes(status) ||
      !["/videos/{id}/content", "/video/generations/{id}/content"].includes(content)) {
    throw new Error("无效的视频状态或内容相对路径 / Invalid relative video status or content path");
  }
  return { endpoint, status, content,
    fragment: "#" + new URLSearchParams({ "video-status": status, "video-content": content }).toString() };
}
