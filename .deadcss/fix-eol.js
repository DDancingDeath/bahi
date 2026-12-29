// Re-stage changed files that have CRs in HEAD so each kept line keeps its original line ending.
const fs = require('fs');
const { execSync } = require('child_process');
const files = execSync('git diff --cached --name-only --diff-filter=M', { encoding: 'utf8' }).trim().split('\n');
for (const f of files) {
    const head = execSync(`git cat-file blob HEAD:${f}`).toString('utf8');
    if (!head.includes('\r')) continue;
    const H = head.match(/[^\n]*\n|[^\n]+$/g) || [];
    const hn = H.map((l) => l.replace(/\r?\n$/, ''));
    const W = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').split('\n');
    if (W[W.length - 1] === '') W.pop();
    const n = hn.length, m = W.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = hn[i] === W[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0, j = 0, out = '', lastEol = '\n';
    const crCount = (head.match(/\r\n/g) || []).length;
    const defaultEol = crCount * 2 > H.length ? '\r\n' : '\n';
    while (j < m) {
        if (i < n && hn[i] === W[j]) { out += H[i]; lastEol = H[i].endsWith('\r\n') ? '\r\n' : '\n'; i++; j++; }
        else if (i < n && dp[i + 1][j] >= dp[i][j + 1]) i++;
        else { out += W[j] + (i < n && H[i].endsWith('\r\n') ? '\r\n' : (crCount * 2 > H.length ? '\r\n' : lastEol === '\r\n' ? '\r\n' : defaultEol)); j++; }
    }
    if (!head.endsWith('\n')) out = out.replace(/\r?\n$/, '');
    fs.writeFileSync(f, out);
    const sha = execSync(`git hash-object -w --no-filters ${f}`, { encoding: 'utf8' }).trim();
    const mode = execSync(`git ls-files -s -- ${f}`, { encoding: 'utf8' }).split(' ')[0];
    execSync(`git update-index --cacheinfo ${mode},${sha},${f}`);
    console.log('restaged', f);
}
