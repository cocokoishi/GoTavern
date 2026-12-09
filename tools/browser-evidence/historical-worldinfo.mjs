// The historical worldbook comparison is never a current 1.19.1 claim.
// Preserve its exact observed bytes and independently verify its declared
// historical identity instead of rerunning an obsolete network driver.
import {createHash} from 'node:crypto';

export const historicalWorldInfoFile = 'worldinfo-slots-comparison.json';
export const historicalWorldInfoSHA256 = '9742f8e0a502a1a7a6a3c47443cf1b1c4c61974914711dcf979b142595f964bb';
const pinnedBaseline = 'SillyTavern 1.19.0 @ 06bde939fb1e9c4c8d8641d810f0a916b5bce127';
const required = [
    'beforeSlotPresent','afterSlotPresent','depthSlotPresent','beforeSlotPrecedesAfterSlot',
    'systemSlotsPrecedeHistory','depthSlotLandsInsideHistory','depthSlotKeepsItsRole',
    'slotOrderEqualsPinned','depthOffsetEqualsPinned','depthOffsetMatchesThePinnedMeasurement',
    'requestedDepthMatchesOnBothSubjects','nodeEqualsGo','subjectsAreDistinguishable','driveCompleted',
];

export function historicalWorldInfoProblems(bytes) {
    const problems=[];
    if(!Buffer.isBuffer(bytes))return ['expected the committed historical world-info artifact bytes'];
    if(createHash('sha256').update(bytes).digest('hex')!==historicalWorldInfoSHA256)
        problems.push('historical 1.19.0 world-info archive digest changed');
    let record;
    try { record=JSON.parse(bytes); } catch { return [...problems,'historical world-info archive is invalid JSON']; }
    if(record?.pinnedBaseline!==pinnedBaseline)problems.push('historical world-info archive was relabelled');
    if(record?.verdict!=='PASS'||!Array.isArray(record?.failedGuards)||record.failedGuards.length)
        problems.push('historical world-info archive has no original passing verdict');
    for(const guard of required)if(record?.guards?.[guard]!==true)
        problems.push('historical world-info archive is missing original passing guard '+guard);
    return problems;
}
