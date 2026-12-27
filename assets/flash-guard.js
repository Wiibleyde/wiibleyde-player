const WIDTH = 32;
const HEIGHT = 18;
const SAMPLE_MS = 33;

/**
 * Limits, after WCAG 2.3.1: a flash is a pair of opposite luminance changes of at
 * least 10 %, whose darker side is below 0.8, over a quarter of the picture.
 */
const MIN_CHANGE = 0.1;
const MAX_DARK = 0.8;
const MIN_AREA = 0.25;
const LIMITS = {
    everyone: { flashes: 3, dimmed: 0.35, holdMs: 2000 },
    epilepsy: { flashes: 1, dimmed: 0.2, holdMs: 5000 },
};

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => {
    const value = i / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
});

/** Counts flashes in a sequence of small RGBA frames */
export class FlashDetector {
    #extremes = null;
    #direction = 0;
    #changes = [];

    /** @returns {number} flashes over the last second */
    push(pixels, now) {
        const count = pixels.length / 4;
        this.#extremes ??= { low: new Float32Array(count).fill(1), high: new Float32Array(count) };
        const { low, high } = this.#extremes;
        let rising = 0;
        let falling = 0;

        for (let i = 0; i < count; i++) {
            const p = i * 4;
            const light = 0.2126 * LINEAR[pixels[p]] + 0.7152 * LINEAR[pixels[p + 1]] + 0.0722 * LINEAR[pixels[p + 2]];
            low[i] = Math.min(low[i], light);
            high[i] = Math.max(high[i], light);
            if (light - low[i] >= MIN_CHANGE && low[i] < MAX_DARK) rising++;
            if (high[i] - light >= MIN_CHANGE && light < MAX_DARK) falling++;
        }

        const direction = this.#direction <= 0 && rising >= count * MIN_AREA ? 1 : this.#direction >= 0 && falling >= count * MIN_AREA ? -1 : 0;
        if (direction) {
            this.#direction = direction;
            this.#changes.push(now);
            for (let i = 0; i < count; i++) {
                const p = i * 4;
                const light = 0.2126 * LINEAR[pixels[p]] + 0.7152 * LINEAR[pixels[p + 1]] + 0.0722 * LINEAR[pixels[p + 2]];
                low[i] = light;
                high[i] = light;
            }
        }

        while (this.#changes[0] <= now - 1000) this.#changes.shift();
        return Math.floor(this.#changes.length / 2);
    }
}

/**
 * Darkens the picture while the video flashes too much. It reacts to flashes
 * already shown, so the first ones of a burst do get through.
 */
export class FlashGuard {
    #limits = LIMITS.everyone;
    #dimmedUntil = 0;

    constructor(video, targets) {
        const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
        const context = canvas.getContext('2d', { willReadFrequently: true });
        const detector = new FlashDetector();
        for (const target of targets) target.style.transition = 'filter 150ms linear';

        setInterval(() => {
            if (video.readyState < video.HAVE_CURRENT_DATA) return;
            const now = performance.now();
            context.drawImage(video, 0, 0, WIDTH, HEIGHT);
            const flashes = detector.push(context.getImageData(0, 0, WIDTH, HEIGHT).data, now);
            if (flashes >= this.#limits.flashes) this.#dimmedUntil = now + this.#limits.holdMs;

            const filter = now < this.#dimmedUntil ? `brightness(${this.#limits.dimmed})` : '';
            for (const target of targets) {
                if (target.style.filter !== filter) target.style.filter = filter;
            }
        }, SAMPLE_MS);
    }

    set epilepsy(enabled) {
        this.#limits = enabled ? LIMITS.epilepsy : LIMITS.everyone;
    }
}
