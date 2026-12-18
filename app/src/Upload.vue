<template lang="pug">
  .upload-app#uploadApp
    .topbar
      h1
        a.brand(href='.') NyShare
      .topbar-actions
        a.btn.btn-primary(
          v-if='!showLogin',
          @click='newSession()',
          @keydown.enter.prevent='newSession()',
          @keydown.space.prevent='newSession()',
          :title='$root.lang.newUpload',
          tabindex="-1",
          role="button"
        )
          icon.fa-fw(name="fa-cloud-upload-alt")
          span.hidden-xs  {{ $root.lang.newUpload }}
        a.btn.btn-dark(href='/admin') Manage
    .alert.alert-danger(v-show="error")
      strong
        icon.fa-fw(name="fa-exclamation-triangle")
        |  {{ error }}
    form.well.upload-uploadPassword(v-if='showLogin', @submit.prevent='setUploadPass()')
      h3 {{ $root.lang.uploadPassword }}
      .form-group
        input.form-control(type='password', v-model='uploadPassword', autofocus)
      p.text-danger(v-show='uploadPasswordWrong')
        strong {{ $root.lang.accessDenied }}
      |
      button.uploadPass.btn.btn-primary(:disabled='uploadPassword.length<1', type="submit")
        icon.fa-fw(name="fa-key")
        |  {{ $root.lang.login }}
    .upload-main(v-else-if="$root.configFetched")
      .well(v-show="state === 'uploaded'")
        .pull-right.btn-group.upload-success-btns
          a.btn.btn-primary(
            v-if="!disableQrCode",
            @click.prevent="showQrCode",
            @keydown.enter.prevent="showQrCode",
            @keydown.space.prevent="showQrCode",
            href="#",
            :title="$root.lang.showQrCode",
            tabindex="0",
            role="button"
          )
            icon.fa-fw(name="fa-qrcode")
            | QR-Code
          a.btn.btn-primary(
            :href="mailLnk",
            :title="$root.lang.sendViaMail",
            tabindex="0"
          )
            icon.fa-fw(name="fa-envelope")
            |  {{ $root.lang.email }}
          clipboard.btn.btn-primary(
            :value='shareUrl',
            :title="$root.lang.copyToClipboard",
            tabindex="0"
          )
        h3.text-success
          icon.fa-fw(name="fa-check")
          |  {{ $root.lang.uploadCompleted }}
        .share-code-result(v-if="sid")
          span.title {{ $root.lang.shareCode }}
          .share-code-row
            share-code(readonly, large, :code="sid")
            clipboard.btn.btn-default(
              :value="sid.toUpperCase()",
              :title="$root.lang.copyShareCode",
              tabindex="0"
            )
              template(#text)  {{ $root.lang.copyShareCode }}
        div.share-link
          span.title {{ $root.lang.downloadLink }}:
          |
          a(:href='shareUrl') {{ shareUrl }}
      .row.overall-process(v-show="state === 'uploading'")
        .col-xs-12
          icon(name="fa-spinner", scale="2", animation="spin")
          .progress
            .progress-bar.progress-bar-success.progress-bar-striped.active(:style="{width: percentUploaded+'%'}")
              span(v-show='percentUploaded>8') {{ percentUploaded }}%
              span(v-show='percentUploaded>15' style="margin-left: 10px") ({{ humanFileSize(bytesUploaded) }} / {{ humanFileSize(bucketSize) }})
      .row
        .col-sm-7
          files
        .col-sm-5
          settings
          .text-right(v-show='showUploadBtn')
            button#uploadBtn.btn.btn-lg.btn-success(@click="$store.dispatch('upload/upload')")
              icon.fa-fw(name="fa-upload")
              |  {{ $root.lang.upload }}
          .text-right(v-show="state === 'uploadError'")
            button#uploadRetryBtn.btn.btn-lg.btn-success(@click="$store.dispatch('upload/upload')")
              icon.fa-fw(name="fa-upload")
              |  {{ $root.lang.retry }}
    //- Outside the upload password gate on purpose: receiving needs no upload rights
    .panel.panel-default.code-entry(v-if="state === 'new' && $root.lang.openShare")
      .panel-heading
        strong {{ $root.lang.openShare }}
      .panel-body
        p.text-muted {{ $root.lang.openShareHint }}
        form.code-entry-form(@submit.prevent="openShare(enteredCode)")
          share-code(
            ref="codeEntry",
            :invalid="!!codeError",
            :disabled="codeChecking",
            @complete="onCodeComplete",
            @change="onCodeChange"
          )
          button.btn.btn-primary(type="submit", :disabled="!enteredCode || codeChecking")
            icon.fa-fw(:name="codeChecking ? 'fa-spinner' : 'fa-arrow-right'", :animation="codeChecking ? 'spin' : undefined")
            |  {{ $root.lang.open }}
        p.text-danger(v-if="codeError", role="alert") {{ codeError }}
</template>

<script>
  import { Encoder, Byte } from "@nuintun/qrcode";
  import { mapState, mapGetters } from 'vuex';

  import Settings from './Upload/Settings.vue';
  import Files from './Upload/Files.vue';
  import Clipboard from './common/Clipboard.vue'
  import ShareCode from './common/ShareCode.vue'
  import { humanFileSize } from "./common/util";

  export default {
    name: 'Upload',
    components: {
      Settings,
      Files,
      Clipboard,
      ShareCode,
    },

    data() {
      return {
        uploadPassword: '',
        uploadPasswordWrong: null,
        enteredCode: '',
        codeError: '',
        codeChecking: false,
      }
    },

    computed: {
      ...mapState(['state']),
      ...mapState('config', ['uploadPassRequired', 'uploadPass', 'requireBucketPassword', 'disableQrCode']),
      ...mapState('upload', ['sid', 'files', 'password']),
      ...mapGetters(['error', 'disabled']),
      ...mapGetters('upload', ['percentUploaded', 'shareUrl', 'bucketSize', 'bytesUploaded']),
      mailLnk: function() {
        return this.$store.state.config
          && this.$store.state.config.mailTemplate
          && this.$store.state.config.mailTemplate.replace('%%URL%%', this.shareUrl);
      },
      showLogin() {
        return this.uploadPassRequired && this.uploadPasswordWrong !== false;
      },
      showUploadBtn() {
        return this.files.length
          && !this.disabled
          && (this.requireBucketPassword && this.password || !this.requireBucketPassword)
      }
    },

    watch: {
      state: function(val) {
        if (val === 'uploaded' || val === 'uploadError') {
          const el = document.getElementById('uploadApp');
          if (!el || !el.scrollIntoView) return;
          el.scrollIntoView(true);
        }
      }
    },

    methods: {
      newSession() {
        if (!confirm(this.$root.lang.createNewUploadSession)) return;
        document.location.reload();
      },
      async setUploadPass() {
        try {
          this.$store.commit('config/SET', {uploadPass: this.uploadPassword});
          await this.$store.dispatch('config/fetch');
          this.uploadPasswordWrong = false;
        } catch(e) {
          if(e.code === 'PWDREQ') {
            this.uploadPassword = '';
            this.uploadPasswordWrong = true;
          } else {
            console.error(e);
          }
        }
      },
      showQrCode() {
        const qrcode = new Encoder({level: 'H'}).encode(new Byte(this.shareUrl));
        const imgSrc = qrcode.toDataURL(7, 10);
        const data = imgSrc.substr(imgSrc.indexOf(',') + 1);
        const byteCharacters = atob(data);
        const byteNumbers = new Array(byteCharacters.length);
        for (let i = 0; i < byteCharacters.length; i++) {
          byteNumbers[i] = byteCharacters.charCodeAt(i);
        }
        const byteArray = new Uint8Array(byteNumbers);
        const file = new Blob([byteArray], { type: 'image/gif;base64' });
        window.open(URL.createObjectURL(file));
      },
      onCodeComplete(code) {
        this.enteredCode = code;
        this.openShare(code);
      },
      onCodeChange() {
        this.enteredCode = '';
        this.codeError = '';
      },
      // Checks the code against the share's metadata endpoint before leaving
      // the page: 200 is an open share, 401 one with a password; both exist
      async openShare(code) {
        const sid = (code || '').toLowerCase();
        if (!sid || this.codeChecking) return;
        this.codeChecking = true;
        this.codeError = '';
        try {
          const res = await fetch(encodeURIComponent(sid) + '.json', { cache: 'no-store' });
          if (res.status === 200 || res.status === 401) {
            document.location.href = document.head.getElementsByTagName('base')[0].href + encodeURIComponent(sid);
            return;
          }
          this.codeError = this.$root.lang.shareCodeNotFound;
        } catch (e) {
          this.codeError = this.$root.lang.shareCodeCheckFailed;
        }
        this.codeChecking = false;
      },
      humanFileSize
    }

  }
</script>

<style>
  @media all and (max-width: 500px) {
    .well {
      padding: 19px 8px;
    }
    .upload-success-btns {
      width: 100%;
      margin-bottom: 10px;
    }

    .upload-success-btns .btn {
      padding: 7px 5px;
      font-size: 12px;
    }
  }
</style>
