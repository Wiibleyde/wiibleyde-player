const ON = ['', 'true', '1', 'yes', 'on'];
const OFF = ['false', '0', 'no', 'off'];

/**
 * `alpha` or `alpha=stacked`: stacked colour + mask frame.
 * `alpha=00ff00`, `%2300ff00` or `0f0`: chroma key on that colour.
 */
function readAlpha(params, number) {
    const raw = params.get('alpha')?.trim().replace(/^#/, '').toLowerCase();
    if (raw === undefined || OFF.includes(raw)) return null;
    if (raw === 'stacked' || ON.includes(raw)) return { mode: 'stacked' };

    const hex = /^[0-9a-f]{3}$/.test(raw) ? raw.replace(/./g, '$&$&') : raw;
    if (!/^[0-9a-f]{6}$/.test(hex)) {
        console.error(`alpha: "${raw}" is neither a flag nor an RRGGBB colour, ignoring`);
        return null;
    }
    return {
        mode: 'chroma',
        key: [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255),
        tolerance: number('tolerance', 0.4),
        smoothness: number('smoothness', 0.08),
        spill: number('spill', 0.1),
    };
}

export function readConfig(search) {
    const params = new URLSearchParams(search);
    const enabled = (name) => ON.includes(params.get(name)?.trim().toLowerCase());
    const notFalse = (name) => params.get(name) !== 'false';
    const number = (name, fallback) => {
        const value = Number(params.get(name));
        return params.has(name) && Number.isFinite(value) ? value : fallback;
    };

    const query = new URLSearchParams({
        app: params.get('app') ?? 'live',
        stream: params.get('stream') ?? 'livestream',
    });
    if (params.get('eip')) query.set('eip', params.get('eip'));
    const host = params.get('host') ?? 'rtc-stream.wiibleyde.dev';

    return {
        whepUrl: `${params.get('protocol') ?? 'https'}://${host}/rtc/v1/whep/?${query}`,
        muted: notFalse('muted'),
        autoplay: notFalse('autoplay'),
        playsinline: notFalse('playsinline'),
        flashGuard: notFalse('flashGuard'),
        controls: enabled('controls'),
        disablePictureInPicture: enabled('disablePictureInPicture'),
        spatial3d: enabled('spatial3d'),
        led: enabled('led'),
        noOfflineImage: enabled('noOfflineImage'),
        alpha: readAlpha(params, number),
    };
}
