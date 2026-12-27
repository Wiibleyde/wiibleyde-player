import { startAlphaRenderer } from './alpha.js';
import { readConfig } from './config.js';
import { FlashGuard } from './flash-guard.js';
import { readSpeakers, SpatialAudio } from './spatial-audio.js';
import { keepPlaying } from './whep.js';

const config = readConfig(window.location.search);
const video = document.getElementById('v');
const canvas = document.getElementById('c');
const offline = document.getElementById('offline-img');

document.body.classList.toggle('led', config.led);
document.body.classList.toggle('alpha', config.alpha !== null);
document.body.classList.add('offline');
if (!config.noOfflineImage) offline.src = 'assets/offline.png';

// Muted playback is always allowed to start, sound is restored afterwards.
video.muted = true;
video.autoplay = config.autoplay;
video.controls = config.controls;
video.playsInline = config.playsinline;
video.disablePictureInPicture = config.disablePictureInPicture;

const audio = config.spatial3d ? new SpatialAudio(config.muted) : null;
const guard = config.flashGuard ? new FlashGuard(video, [video, canvas]) : null;
if (config.alpha) startAlphaRenderer(video, canvas, config.alpha);

/**
 * Messages from the game (SendDuiMessage):
 *   { type: 'position', coordinates: {x,y,z}, camera: {x,y,z} }     player, forward vector
 *   { type: 'screenPosition', coordinates: {x,y,z}, radius }        single speaker
 *   { type: 'screenPosition', radius, speakers: [{x,y,z,radius?}] } speaker rig
 *   { type: 'epilepsy', enabled }                                   player's epilepsy mode
 */
window.addEventListener('message', ({ data }) => {
    if (data?.type === 'position') audio?.setListener(data);
    else if (data?.type === 'screenPosition') audio?.setSpeakers(readSpeakers(data));
    else if (data?.type === 'epilepsy' && guard) guard.epilepsy = data.enabled === true;
});

keepPlaying(video, config.whepUrl, {
    onPlaying(stream) {
        document.body.classList.remove('offline');
        if (audio) audio.attach(stream);
        else video.muted = config.muted;
    },
    onOffline() {
        document.body.classList.add('offline');
        video.muted = true;
        audio?.detach();
    },
});
