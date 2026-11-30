const video = document.querySelector('video');
const player = document.querySelector('main');
const transport = document.querySelector('.transport');
const play = document.querySelector('#play');
const seek = document.querySelector('#seek');
const error = document.querySelector('#error');
let objectUrl;

function playVideo() {
    video.play().catch(() => {
        if (video.error) error.textContent = 'WebView не смог открыть это видео.';
    });
}

play.addEventListener('click', () => {
    if (video.paused) playVideo();
    else video.pause();
});
video.addEventListener('play', () => { play.textContent = 'Пауза'; });
video.addEventListener('pause', () => { play.textContent = 'Играть'; });
video.addEventListener('durationchange', () => { seek.max = video.duration; });
video.addEventListener('timeupdate', () => { seek.value = video.currentTime; });
video.addEventListener('error', () => { error.textContent = 'WebView не смог открыть это видео.'; });
seek.addEventListener('input', () => { video.currentTime = Number(seek.value); });
document.querySelector('#full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else player.requestFullscreen().catch(() => {});
});
document.querySelector('input[type=file]').addEventListener('change', (event) => {
    const file = event.target.files[0];
    if (!file) return;
    error.textContent = '';
    video.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(file);
    player.toggleAttribute('data-loaded', true);
    video.src = objectUrl;
    transport.hidden = false;
    playVideo();
});
