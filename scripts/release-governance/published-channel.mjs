// Check publication from a downloader's point of view. Stable and preview
// tags use the same classifier that release.yml and docker.yml use.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const classifier = fileURLToPath(new URL('../classify-version-tag.sh', import.meta.url));
const classify = tag => execFileSync('bash', [classifier, tag], { encoding: 'utf8' }).trim();

export function publishedChannel(tag, release, latest, redirect) {
    const channel = classify(tag);
    assert.ok(['stable', 'prerelease'].includes(channel));
    assert.equal(release.tag_name, tag, 'published tag');
    assert.equal(release.draft, false, 'draft release');
    assert.equal(release.prerelease, channel === 'prerelease', 'release channel');
    assert.equal(latest.draft, false, 'draft latest');
    assert.equal(latest.prerelease, false, 'prerelease at latest');
    assert.equal(classify(latest.tag_name), 'stable', 'stable tag');
    assert.equal(redirect, 'https://github.com/cocokoishi/GoTavern/releases/tag/' + latest.tag_name, 'public redirect');
    assert.equal(latest.tag_name === tag, channel === 'stable', 'latest tag selection');
    const archives = release.assets.filter(a => a.name === 'gotavern-linux-amd64.tar.gz');
    assert.equal(archives.length, 1, 'unique Linux archive');
    assert.equal(archives[0].state, 'uploaded', 'archive upload');
    assert.match(archives[0].digest, /^sha256:[a-f0-9]{64}$/, 'archive digest');
    return { stable: latest.tag_name, digest: archives[0].digest };
}

export function publishedImages(tag, stable, targetDigest, stableDigest, latestDigest) {
    assert.equal(classify(stable), 'stable', 'stable image tag');
    for (const digest of [targetDigest, stableDigest, latestDigest]) {
        assert.match(digest, /^ghcr\.io\/cocokoishi\/gotavern@sha256:[a-f0-9]{64}$/, 'image digest');
    }
    assert.equal(latestDigest, stableDigest, 'latest image differs from the stable image');
    assert.equal(tag === stable, classify(tag) === 'stable', 'stable image selection');
    assert.equal(targetDigest === latestDigest, tag === stable, 'version digest on the wrong channel');
}
