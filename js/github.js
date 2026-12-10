/**
 * GitHub REST API integration for publishing photos & updating photos.json
 * directly from a static GitHub Pages deployment.
 */

const API_BASE = 'https://api.github.com';

async function ghRequest(path, token, options = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const msg = data && data.message ? data.message : `GitHub API error (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function sanitizeFilename(name) {
  const parts = name.split('.');
  const ext = parts.length > 1 ? `.${parts.pop().toLowerCase().replace(/[^a-z0-9]/g, '')}` : '.jpg';
  const stem = parts
    .join('.')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'photo';
  const suffix = Math.random().toString(36).slice(2, 6);
  return `${stem}-${suffix}${ext}`;
}

export async function testGitHubConnection(cfg) {
  const { owner, repo, branch, token } = cfg;
  if (!owner || !repo) throw new Error('Owner and repository name are required.');
  const repoInfo = await ghRequest(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, token);
  const refInfo = await ghRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${encodeURIComponent(branch)}`,
    token
  );
  const canPush = Boolean(repoInfo.permissions && repoInfo.permissions.push);
  return {
    fullName: repoInfo.full_name,
    defaultBranch: repoInfo.default_branch,
    headSha: refInfo.object?.sha,
    canPush,
  };
}

/**
 * Commit one or more new photos + updated photos.json (and optional extra text files)
 * in a single atomic Git commit.
 */
export async function commitGalleryChanges(
  cfg,
  { newFiles = [], textFiles = [], updatedManifest = null, commitMessage }
) {
  const { owner, repo, branch, token } = cfg;
  if (!token) throw new Error('A GitHub Personal Access Token is required to publish.');

  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  // 1. Get current branch HEAD commit & its tree SHA
  const refData = await ghRequest(`${repoPath}/git/ref/heads/${encodeURIComponent(branch)}`, token);
  const headCommitSha = refData.object.sha;
  const commitData = await ghRequest(`${repoPath}/git/commits/${headCommitSha}`, token);
  const baseTreeSha = commitData.tree.sha;

  // 2. Create blobs for each uploaded image
  const treeEntries = [];
  for (const fileItem of newFiles) {
    const base64 = await blobToBase64(fileItem.blob);
    const blobRes = await ghRequest(`${repoPath}/git/blobs`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: base64, encoding: 'base64' }),
    });
    treeEntries.push({
      path: fileItem.repoPath,
      mode: '100644',
      type: 'blob',
      sha: blobRes.sha,
    });
  }

  // 3. Create blobs for extra text files (e.g. admin-config.json)
  for (const tf of textFiles) {
    const tfBlob = await ghRequest(`${repoPath}/git/blobs`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: tf.content, encoding: 'utf-8' }),
    });
    treeEntries.push({
      path: tf.repoPath,
      mode: '100644',
      type: 'blob',
      sha: tfBlob.sha,
    });
  }

  // 4. Create blob for updated photos.json if provided
  if (updatedManifest) {
    const manifestText = `${JSON.stringify(updatedManifest, null, 2)}\n`;
    const manifestBlob = await ghRequest(`${repoPath}/git/blobs`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: manifestText, encoding: 'utf-8' }),
    });
    treeEntries.push({
      path: 'photos.json',
      mode: '100644',
      type: 'blob',
      sha: manifestBlob.sha,
    });
  }

  // 5. Create new tree
  const treeRes = await ghRequest(`${repoPath}/git/trees`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });

  // 6. Create commit
  const newCommit = await ghRequest(`${repoPath}/git/commits`, token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: commitMessage || `Update photo gallery (${newFiles.length} photo${newFiles.length === 1 ? '' : 's'})`,
      tree: treeRes.sha,
      parents: [headCommitSha],
    }),
  });

  // 7. Advance branch reference
  await ghRequest(`${repoPath}/git/refs/heads/${encodeURIComponent(branch)}`, token, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });

  return {
    commitSha: newCommit.sha,
    commitUrl: `https://github.com/${owner}/${repo}/commit/${newCommit.sha}`,
  };
}

/**
 * Query GitHub Actions workflow runs for the latest commit to track GitHub Pages rebuild status.
 */
export async function fetchCommitDeployStatus(cfg, commitSha) {
  const { owner, repo, token } = cfg;
  if (!owner || !repo || !token || !commitSha) return null;
  const data = await ghRequest(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/runs?head_sha=${encodeURIComponent(commitSha)}&per_page=3`,
    token
  );
  const run = Array.isArray(data?.workflow_runs) ? data.workflow_runs[0] : null;
  if (!run) return { status: 'queued', conclusion: null, htmlUrl: null };
  return {
    status: run.status,
    conclusion: run.conclusion,
    htmlUrl: run.html_url,
  };
}
