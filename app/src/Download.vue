<template lang="pug">
  .download-app
    .topbar
      h1
        a.brand(href='.') NyShare
      a.btn.btn-primary(@click='newSession()', :title='$root.lang.newUpload')
        icon.fa-fw(name="fa-cloud-upload-alt")
        span.hidden-xs  {{ $root.lang.newUpload }}
    .alert.alert-danger(v-show="error")
      strong
        icon.fa-fw(name="fa-exclamation-triangle")
        |  {{ error }}
    .well(v-if='needsPassword')
      h3 {{ $root.lang.password }}
      .form-group
        input.form-control(type='password', v-model='password', @keyup.enter='password.length && fetchBucket()' autofocus)
      p.text-danger(v-show='passwordWrong')
        strong {{ $root.lang.accessDenied }}
      |
      button.decrypt.btn.btn-primary(:disabled='password.length<1', @click='fetchBucket()')
        icon.fa-fw(name="fa-key")
        |  {{ $root.lang.decrypt }}
    .panel.panel-primary(v-if='!needsPassword && !loading')
      .panel-heading
        strong {{ $root.lang.files }}
        div.pull-right.btn-group.btn-download-archive(v-if="downloadsAvailable")
          a.btn.btn-sm.btn-default(
            @click="downloadAll('zip')"
            @keydown.enter.prevent="downloadAll('zip')"
            @keydown.space.prevent="downloadAll('zip')"
            :title="$root.lang.zipDownload"
            tabindex="0"
            role="button"
          )
            icon.fa-fw(name="fa-download")
            |  zip
          a.btn.btn-sm.btn-default(
            @click="downloadAll('tar.gz')"
            @keydown.enter.prevent="downloadAll('tar.gz')"
            @keydown.space.prevent="downloadAll('tar.gz')"
            :title="$root.lang.tarGzDownload"
            tabindex="0"
            role="button"
          )
            icon.fa-fw(name="fa-download")
            |  tar.gz
      .panel-body
        table.table.table-hover.table-striped.files
          tbody
            tr(
              v-for='file in files',
              style='cursor: pointer',
              @click='download(file)',
              @keydown.enter.prevent='download(file)',
              @keydown.space.prevent='download(file)',
              tabindex="0",
              role="button"
            )
              td.file-icon
                file-icon(:file='file')
              td
                div.pull-right.btn-group
                  clipboard.btn.btn-sm.btn-default(:value='baseURI + file.url', @change='copied(file, $event)', :title='$root.lang.copyToClipboard', v-if="!file.metadata.encrypted")
                    a
                      icon(name="fa-copy")
                  a.btn.btn-sm.btn-default(:title="$root.lang.preview", @click.prevent.stop="preview=file", v-if="file.previewType")
                    icon(name="fa-eye")
                i.pull-right.fa.fa-check.text-success.downloaded(v-show='file.downloaded')
                p
                  strong {{ file.metadata.name }}
                  small.file-size(v-if="isFinite(file.size)") ({{ humanFileSize(file.size) }})
                p {{ file.metadata.comment }}

    preview-modal(:preview="preview", :files="previewFiles", :max-size="config.maxPreviewSize", @close="preview=false")

</template>


<script>
  "use strict";

  import FileIcon from './common/FileIcon.vue';
  import Clipboard from './common/Clipboard.vue';
  import PreviewModal from './Download/PreviewModal.vue';
  import { humanFileSize } from './common/util';
  import { deriveKeys, unhex, plainSize, decryptStream } from './common/crypto';
  import { saveStream } from './Download/saveStream';

  // CryptoKey must stay out of Vue's reactive proxy or WebCrypto rejects it
  let aesKey = null;

  function getPreviewType(file, maxSize) {
    if(!file || !file.metadata) return false;
    if(file.metadata.retention === 'one-time') return false;
    if(file.metadata.encrypted) return false;
    if(file.size > maxSize) return false;
    if(file.metadata.type && file.metadata.type.match(/^image\/.*/)) return 'image';
    else if(file.metadata.type && file.metadata.type.match(/(text\/|xml|json|javascript|x-sh)/)
      || file.metadata.name && file.metadata.name
        .match(/\.(jsx|vue|sh|pug|less|scss|sass|c|h|conf|log|bat|cmd|lua|class|java|py|php|yml|sql|md)$/)) {
      return 'text';
    }
    return false;
  }

  export default {
    name: 'app',
    components: { FileIcon, Clipboard, PreviewModal },
    data () {
      return {
        files: [],
        sid: document.location.pathname.match(/^.*\/([^\/?#]+)/)[1],
        baseURI: document.head.getElementsByTagName('base')[0].href.replace(/\/$/, ''),
        passwordWrong: false,
        needsPassword: false,
        loading: true,
        password: '',
        content: '',
        error: '',
        config: {},
        archiveToken: '',
        preview: false
      }
    },

    computed: {
      downloadsAvailable: function() {
        // archives would contain ciphertext
        if (!this.archiveToken || this.files.some(f => f.metadata.encrypted)) return false;
        return this.files.filter(f => !f.downloaded || f.metadata.retention !== 'one-time').length > 0
      },
      previewFiles: function() {
        return this.files.filter(f => !!f.previewType);
      }
    },

    methods: {
      download(file) {
        if(file.downloaded && file.metadata.retention === 'one-time') {
          alert(this.$root.lang.oneTimeDownloadExpired);
          return;
        }
        if(file.metadata.encrypted) return this.downloadEncrypted(file);
        const aEl = document.createElement('a');
        aEl.setAttribute('href', file.url);
        aEl.setAttribute('download', file.metadata.name);
        aEl.style.display = 'none';
        document.body.appendChild(aEl);
        aEl.click();
        document.body.removeChild(aEl);
        file.downloaded = true;
      },

      // Single streaming fetch on purpose: one-time files are deleted when
      // the first response finishes, so Range requests would lose them.
      async downloadEncrypted(file) {
        if (file.downloading) return;
        file.downloading = true;
        try {
          const res = await fetch(file.url);
          if (!res.ok) throw new Error(`${ res.status } ${ res.statusText }`);
          const sink = await saveStream(this.baseURI, file.metadata.name, file.size);
          await decryptStream(aesKey, unhex(file.metadata.iv), res.body, sink);
          file.downloaded = true;
        } catch (e) {
          this.error = e.message || String(e);
        }
        file.downloading = false;
      },

      downloadAll(format) {
        const token = this.archiveToken;
        if (!token) {
          console.error('Archive token not found.');
          return;
        }
        const baseURI = document.head.getElementsByTagName('base')[0].href.replace(/\/$/, '');
        const url = baseURI + '/files/' + this.sid + '++' + token + '.' + format;
        const a = document.createElement('a');
        a.href = url;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        this.files.forEach(f => { f.downloaded = true; });
      },

      copied(file, $event) {
        file.downloaded = $event === 'copied';
      },

      humanFileSize,

      newSession() {
        document.location.href = this.$root.baseURI;
      },

      isFinite: Number.isFinite,

      // Sends the token derived from the password. Shares uploaded before
      // end-to-end support stored a hash of the raw password, so a 401 is
      // retried once with the password itself.
      async fetchBucket() {
        let tries = [''];
        if (this.password) {
          const { key, authToken } = await deriveKeys(this.password, this.sid);
          aesKey = key;
          tries = [authToken, this.password];
        }
        for (const pass of tries) {
          const status = await this.request(pass);
          if (status !== 401) return;
        }
        if (this.needsPassword) this.passwordWrong = true;
        else this.needsPassword = true;
        this.loading = false;
      },

      async request(pass) {
        const res = await fetch(this.sid + '.json', { headers: pass ? { 'x-download-pass': pass } : {} });
        if (res.status === 200) {
          const data = await res.json();
          this.config = data.config;
          this.archiveToken = data.archiveToken || '';
          this.files = data.items.map(f => Object.assign(f, {
            size: f.metadata.encrypted ? plainSize(f.size) : f.size,
            downloaded: false,
            downloading: false,
            previewType: getPreviewType(f, this.config.maxPreviewSize)
          }));
          this.loading = false;
          this.needsPassword = false;
        } else if (res.status !== 401) {
          this.error = `${ res.status } ${ res.statusText }: ${ await res.text() }`;
        }
        return res.status;
      },
    },

    beforeMount() {
      this.fetchBucket();
    }
  }
</script>
