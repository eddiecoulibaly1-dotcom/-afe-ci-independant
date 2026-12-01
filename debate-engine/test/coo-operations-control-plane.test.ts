[object Object]
test("E14.55: existing COO governance mutation routes retain their owner-only gates", async () => {
  const source = await readFile(platformUrl, "utf8");
  assert.match(source, /resource === "settings"[\s\S]*?if \(method === "PATCH"\)[\s\S]*?a\.role !== "owner"/);
  assert.match(source, /resource === "orchestrations" && p\[6\] && p\[7\] === "decisions"[\s\S]*?requireAccess\(workspaceId, user, "owner"\)/);
  assert.match(source, /p\[6\] && p\[7\] === "review" && \["GET", "POST"\]\.includes\(method\)[\s\S]*?method === "POST" \? "owner" : "viewer"/);
  assert.match(source, /resource === "archives" && p\[6\] && p\[7\] === "complete"[\s\S]*?requireAccess\(workspaceId, user, "owner"\)/);
  assert.match(source, /resource === "execute-next" && method === "POST"[\s\S]*?requireAccess\(workspaceId, user, "owner"\)/);
  assert.match(source, /resource === "supervision" && p\[6\] === "recover" && method === "POST"[\s\S]*?requireAccess\(workspaceId, user, "owner"\)/);
});
