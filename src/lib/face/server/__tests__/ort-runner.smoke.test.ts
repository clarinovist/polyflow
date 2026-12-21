import { existsSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { createServerFaceEngine } from '../engine';
import {
    createOrtRunner,
    defaultModelDir,
    SFACE_MODEL_FILE,
    YUNET_MODEL_FILE,
} from '../ort-runner';

const hasModels = [YUNET_MODEL_FILE, SFACE_MODEL_FILE].every((file) =>
    existsSync(path.join(defaultModelDir(), file)),
);

// Model tidak ada di repo (diunduh scripts/fetch-face-assets.mjs); CI bisa tanpa model.
describe.skipIf(!hasModels)('real ORT engine (smoke)', () => {
    it('loads both models and reports no face for a blank image', async () => {
        const engine = createServerFaceEngine({
            createRunner: () => createOrtRunner(),
        });
        const blank = await sharp({
            create: { width: 320, height: 240, channels: 3, background: '#707070' },
        })
            .jpeg()
            .toBuffer();

        const reading = await engine.analyzeImageBuffer(blank, { mirror: true });

        expect(reading).toBeNull();
    }, 60_000);
});
