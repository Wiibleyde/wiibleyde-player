import { describe, expect, test } from 'bun:test';
import { readConfig } from '../assets/config.js';
import { FlashDetector } from '../assets/flash-guard.js';
import { readSpeakers } from '../assets/spatial-audio.js';
import { retryDelay } from '../assets/whep.js';

describe('config', () => {
    test('defaults', () => {
        const config = readConfig('');
        expect(config.whepUrl).toBe('https://rtc-stream.wiibleyde.dev/rtc/v1/whep/?app=live&stream=livestream');
        expect(config).toMatchObject({ muted: true, autoplay: true, spatial3d: false, led: false, alpha: null, flashGuard: true });
    });

    test('URL used by the show screens', () => {
        expect(readConfig('?muted=false&spatial3d=true&led=false')).toMatchObject({ muted: false, spatial3d: true, led: false });
    });

    test('alpha variants', () => {
        for (const search of ['?alpha', '?alpha=1', '?alpha=stacked']) expect(readConfig(search).alpha).toEqual({ mode: 'stacked' });
        for (const search of ['?alpha=00ff00', '?alpha=%2300FF00', '?alpha=0f0']) expect(readConfig(search).alpha.key).toEqual([0, 1, 0]);
        expect(readConfig('?alpha=false').alpha).toBeNull();
        expect(readConfig('?alpha=0f0&tolerance=0.2').alpha.tolerance).toBe(0.2);
    });
});

test('retries slow down and spread out', () => {
    expect(retryDelay(0, 1)).toBe(500);
    expect(retryDelay(20, 1)).toBe(5000);
    expect(retryDelay(20, 0)).toBe(2500);
});

test('speakers inherit the shared radius and invalid ones are dropped', () => {
    expect(readSpeakers({ coordinates: { x: 1, y: 2, z: 3 }, radius: 40 })).toEqual([{ position: [1, 2, 3], radius: 40 }]);
    expect(readSpeakers({ radius: 8, speakers: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1, radius: 3 }, { x: 'a' }, null] })).toEqual([
        { position: [0, 0, 0], radius: 8 },
        { position: [1, 1, 1], radius: 3 },
    ]);
});

describe('flash detection', () => {
    const frame = (level, share = 1) => {
        const pixels = new Uint8ClampedArray(32 * 18 * 4);
        for (let i = 0; i < pixels.length * share; i++) pixels[i] = level;
        return pixels;
    };
    const worst = (levelAt, share) => {
        const detector = new FlashDetector();
        let max = 0;
        for (let now = 0; now < 4000; now += 33) max = Math.max(max, detector.push(frame(levelAt(now), share), now));
        return max;
    };
    const blink = (hz) => (now) => ((now * hz * 2) / 1000) % 2 < 1 ? 255 : 0;

    test('counts full screen flashes', () => {
        expect(worst(blink(5))).toBeGreaterThanOrEqual(4);
        expect(worst(blink(1))).toBeLessThanOrEqual(1);
    });

    test('counts flashes that ramp over several frames', () => {
        expect(worst((now) => 127 + 127 * Math.sin((now / 1000) * 2 * Math.PI * 5))).toBeGreaterThanOrEqual(4);
    });

    test('ignores small areas, slow fades and still pictures', () => {
        expect(worst(blink(5), 0.1)).toBe(0);
        expect(worst((now) => (now / 4000) * 255)).toBe(0);
        expect(worst(() => 200)).toBe(0);
    });
});
