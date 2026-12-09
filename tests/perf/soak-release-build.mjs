export const beta2Version = 'v0.1.0-beta.2';

export function qualificationBuild(build) {
    return build?.version === beta2Version && build.os === 'linux' && build.arch === 'amd64' &&
        build.cgo === '0' && build.trimpath === 'true';
}
