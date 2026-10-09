import * as tus from "tus-js-client";
import { humanFileSize } from '../../common/util';
import { deriveKeys, randomIv, hex, encryptingReader, CIPHER_CHUNK } from '../../common/crypto';

let onOnlineHandler = null;
let onOnlineHandlerAttached = false;

// Unambiguous alphabet: lowercase letters and digits, excluding o/0/i/l/1
const SID_ALPHABET = 'abcdefghjkmnpqrstvwxyz23456789';
const SID_LENGTH = 7;

function randomSid() {
  try {
    const bytes = new Uint8Array(SID_LENGTH);
    crypto.getRandomValues(bytes);
    return Array.from(bytes).map(b => SID_ALPHABET[b % SID_ALPHABET.length]).join('');
  } catch (e) {
    let result = '';
    for (let i = 0; i < SID_LENGTH; i++) result += SID_ALPHABET[Math.floor(Math.random() * SID_ALPHABET.length)];
    return result;
  }
}

function getSid() {
  // support setting an explicit SID by location search param
  const match = document.location.search.match(/sid=([^&]+)/);
  if (match) {
    return match[1];
  } else {
    return randomSid();
  }
}

export default {
  namespaced: true,

  state: {
    retention: null,
    password: '',
    encrypt: false,
    files: [],
    sid: getSid(),
    uploadURI: (window.PSITRANSFER_UPLOAD_PATH || '/') + 'files',
  },

  getters: {
    shareUrl: state => {
      return document.head.getElementsByTagName('base')[0].href + state.sid;
    },
    percentUploaded: (state, getters) => {
      return Math.min(
        Math.round(getters.bytesUploaded / getters.bucketSize * 100), 100);
    },
    bytesUploaded: state => state.files.reduce((sum, file) => sum + file.progress.bytesUploaded, 0),
    bucketSize: state => {
      return state.files.reduce((sum, file) => sum + file._File.size, 0);
    },
    bucketSizeError: (state, getters, rootState) => {
      const maxBucketSize = rootState.config && rootState.config.maxBucketSize;
      if(!maxBucketSize) return false;
      if(getters.bucketSize > maxBucketSize) {
        return rootState.lang.bucketSizeExceed
          .replace('%%', humanFileSize(getters.bucketSize))
          .replace('%%', humanFileSize(maxBucketSize));
      }
      return false;
    }
  },

  mutations: {
    RETENTION(state, seconds) {
      state.retention = seconds;
    },
    PASSWORD(state, pwd) {
      state.password = pwd;
      if (!pwd) state.encrypt = false;
    },
    ENCRYPT(state, on) {
      state.encrypt = on;
    },
    ADD_FILE(state, file) {
      state.files.splice(0, 0, file);
    },
    REMOVE_FILE(state, file) {
      let index = state.files.indexOf(file);
      if (index > -1) state.files.splice(index, 1);
    },
    UPDATE_FILE(state, payload) {
      for (let k in payload.data) {
        payload.file[k] = payload.data[k];
      }
    },
    NEW_SESSION(state) {
      state.password = '';
      state.encrypt = false;
      state.files.splice(0, state.files.length);
      state.sid = randomSid();
    },
  },

  actions: {
    addFiles({ commit, state, rootState }, files) {
      if (state.disabled) return;
      for (let i = 0; i < files.length; i++) {
        let error = false;
        const { maxFileSize } = rootState.config;
        if (maxFileSize && files[i].size > maxFileSize) {
          error = rootState.lang.fileSizeExceed
            .replace('%%', humanFileSize(files[i].size))
            .replace('%%', humanFileSize(maxFileSize))
        }
        // wrap, don't change the HTML5-File-API object
        commit('ADD_FILE', {
          _File: files[i],
          name: files[i].name,
          comment: '',
          progress: { percentage: 0, humanSize: 0, bytesUploaded: 0, speed: 0 },
          uploaded: false,
          error,
          humanSize: humanFileSize(files[i].size),
          _retryDelay: 500,
          _retries: 0,
          _lastProgressTime: null,
          _lastBytesUploaded: 0,
          _lastSpeedCommitTime: 0,
        });
      }
    },

    removeFile({commit, state}, file) {
      commit('REMOVE_FILE', file);
    },

    async upload({ commit, dispatch, state, rootState }) {
      commit('STATE', 'uploading', { root: true });
      commit('ERROR', '', { root: true });

      // The password itself never leaves the device: the server gets a token
      // derived from it, the AES key stays here. See common/crypto.js.
      const { key, authToken } = state.password ? await deriveKeys(state.password, state.sid) : {};
      const encrypt = state.encrypt && !!key;

      if (onOnlineHandler === null) {
        onOnlineHandler = function() {
          onOnlineHandlerAttached = false;
          commit('ERROR', '', { root: true });
          dispatch('upload');
        }
      }
      if (onOnlineHandlerAttached) {
        window.removeEventListener('online', onOnlineHandler);
        onOnlineHandlerAttached = false;
      }

      // upload all files in parallel
      state.files.forEach(async file => {
        file.error = '';
        file._retries = 0;
        file._retryDelay = 500;

        const _File = file._File;
        // keep the same iv across retries so resumed chunks match
        if (encrypt && !file._iv) file._iv = randomIv();
        const startTusUpload = () => {
          new tus.Upload(_File, {
            uploadUrl: file._uploadUrl,
            metadata: {
              sid: state.sid,
              retention: state.retention,
              password: authToken || '',
              name: file.name,
              comment: file.comment,
              type: file._File.type,
              ...(encrypt && { encrypted: '1', iv: hex(file._iv) })
            },
            headers: {
              "x-passwd": rootState.config.uploadPass
            },
            ...(encrypt && { fileReader: encryptingReader(key, file._iv) }),
            parallelUploads: 1,
            chunkSize: encrypt ? CIPHER_CHUNK : 5000000,
            endpoint: state.uploadURI,
            storeFingerprintForResuming: false,
            retryDelays: null,
            onAfterResponse: function(req, res) {
              // Remember uploadUrl for resuming
              if(req.getMethod() === 'POST'
                && req.getURL() === this.endpoint
                && res.getStatus() === 201
              ) {
                file._uploadUrl = res.getHeader('location');
              }
            },
            onError(error) {
              let jsonResMessage = null;
              try {
                jsonResMessage = JSON.parse(error.originalResponse.getBody()).message;
              }
              catch (e) {
              }
              // browser is offline
              if (!navigator.onLine) {
                commit('ERROR', 'You are offline. Your uploads will resume as soon as you are back online.', { root: true });
                if (!onOnlineHandlerAttached) {
                  onOnlineHandlerAttached = true;
                  window.addEventListener('online', onOnlineHandler);
                }
              }
              // Server responded with an error (4xx or 5xx) - no point retrying
              else if (error && error.originalResponse && error.originalResponse._xhr &&
                error.originalResponse._xhr.status >= 400) {
                const msg = jsonResMessage || error.message || error.toString();
                commit('UPDATE_FILE', { file, data: { error: msg } });
                if (state.files.every(f => f.error)) {
                  commit('STATE', 'uploadError', { root: true });
                  commit('ERROR', msg, { root: true });
                }
              }
              // No server response (network error) - retry
              else {
                if (file._retries > 30) {
                  commit('UPDATE_FILE', {
                    file, data: {
                      error: jsonResMessage || error.message || error.toString()
                    }
                  });
                  if (state.files.every(f => f.error)) {
                    commit('STATE', 'uploadError', { root: true });
                    commit('ERROR', 'Upload failed.', { root: true });
                  }
                  return;
                }

                file._retryDelay = Math.min(file._retryDelay * 1.7, 10000);
                file._retries++;
                if (console) console.log(error.message || error.toString(), '; will retry in', file._retryDelay, 'ms');
                setTimeout(startTusUpload, file._retryDelay);
              }
            },
            onProgress(bytesUploaded, bytesTotal) {
              // uploaded=total gets also emitted on error
              if (bytesUploaded === bytesTotal) return;

              file.error = '';
              file._retries = 0;
              file._retryDelay = 500;

              const now = Date.now();
              let speed = file.progress.speed;
              if (file._lastProgressTime !== null) {
                const elapsed = (now - file._lastProgressTime) / 1000;
                if (elapsed > 0) {
                  const instant = (bytesUploaded - file._lastBytesUploaded) / elapsed;
                  speed = speed === 0 ? instant : 0.3 * instant + 0.7 * speed;
                }
              }
              file._lastProgressTime = now;
              file._lastBytesUploaded = bytesUploaded;

              const percentage = Math.round(bytesUploaded / bytesTotal * 10000) / 100;
              const commitSpeed = now - file._lastSpeedCommitTime >= 500;
              if (commitSpeed) file._lastSpeedCommitTime = now;
              commit('UPDATE_FILE', {
                file,
                data: { progress: { percentage, humanSize: humanFileSize(bytesUploaded), bytesUploaded, speed: commitSpeed ? speed : file.progress.speed } }
              });
            },
            onSuccess() {
              commit('UPDATE_FILE', {
                file, data: {
                  uploaded: true,
                  progress: { percentage: 100, humanSize: file.humanSize, bytesUploaded: file._File.size, speed: 0 }
                }
              });
              if (state.files.every(f => f.uploaded)) {
                fetch(state.uploadURI + '/' + state.sid + '?lock=yes', { method: 'PATCH' });
                commit('STATE', 'uploaded', { root: true });
              }
            }
          }).start();
        }
        startTusUpload();
      });
    }
  }

}
