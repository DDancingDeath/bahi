// @ts-check
/**
 * @fileoverview Why Ask's mic could not start, as the line the person sees (D-067). Pure.
 * getUserMedia names its failures (NotAllowedError, NotFoundError, NotReadableError, …); each gets
 * its own message instead of "not allowed" for all. In the Android app a NotAllowedError while
 * Android says the mic IS allowed means the app itself refused the page (an APK built before
 * MODIFY_AUDIO_SETTINGS was declared): the fix is the next app update, not a setting.
 * Ask records with Web Audio into a 16 kHz WAV (services/ask-voice.js, utils/wav.js), not
 * MediaRecorder, so no recorder format (audio/webm, audio/mp4) has to be supported by the WebView.
 * @module utils/ask-mic
 */

/**
 * The message key for a failed mic start.
 * @param {*} err the getUserMedia / Web Audio error
 * @param {{appMicAllowed?: ?boolean}} [p] appMicAllowed: Android's own answer in the app (null: unknown)
 * @returns {string}
 */
export function micErrorKey(err, { appMicAllowed = null } = {}) {
    const name = String(err?.name || '');
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return appMicAllowed === true ? 'msg.ask.mic_app_update' : 'msg.ask.mic_denied';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'msg.ask.mic_none';
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'msg.ask.mic_busy';
    if (name === 'SecurityError' || name === 'NotSupportedError' || name === 'TypeError' || name === 'OverconstrainedError') return 'msg.ask.mic_unavailable';
    return 'msg.ask.mic_start_failed';
}

/**
 * getUserMedia failures worth one more try with the plainest request ({audio: true}): the phone
 * did not like the extra settings (echo cancellation, one channel).
 * @param {*} err
 * @returns {boolean}
 */
export function retryPlainAudio(err) {
    const name = String(err?.name || '');
    return name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'TypeError';
}
