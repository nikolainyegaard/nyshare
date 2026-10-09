<template lang="pug">
  .admin-app
    .topbar
      h1
        a.brand(href='.') NyShare
        span.topbar-tag Admin
      .topbar-actions
        button.btn.btn-sm(@click='refresh()', :disabled='loading')
          icon.fa-fw(name='fa-sync-alt', :animation="loading ? 'spin' : undefined")
          |  Refresh
        form(method='post', action='admin/logout', style='display:contents')
          button.btn.btn-sm(type='submit') Log out

    .alert.alert-danger(v-show='error')
      strong
        icon.fa-fw(name='fa-exclamation-triangle')
        |  {{ error }}

    .alert.alert-warning(v-show='auth.must_change_password')
      | You signed in with a generated password. Set a new one in the Authentication panel below.

    .stat-strip(v-if='loaded')
      .stat-seg
        .stat-value(:class="{ tzero: !shares.length }") {{ shares.length }}
        .stat-label Active shares
      .stat-seg
        .stat-value(:class="{ tzero: !fileCount }") {{ fileCount }}
        .stat-label Files
      .stat-seg
        .stat-value(:class="{ tzero: !totalSize }") {{ humanFileSize(totalSize) }}
        .stat-label Storage used
      .stat-seg
        .stat-value(:class="{ tzero: !totalDownloads }") {{ totalDownloads }}
        .stat-label Downloads served
    .stat-strip(v-else)
      .stat-seg(v-for='n in 4', :key='n')
        .skeleton(style='height: 21px; width: 56px')
        .skeleton(style='height: 11px; width: 90px; margin-top: 4px')

    section.shares-section
      .section-head
        h2.section-title Shares
        small.section-count(v-if='loaded') {{ filteredShares.length === shares.length ? countLabel(shares.length, 'share') : filteredShares.length + ' of ' + countLabel(shares.length, 'share') }}
        input.input-search(
          type='search',
          placeholder='Filter by share ID, file name or IP',
          v-model='query'
        )
      .share-list(v-if='!loaded')
        .skeleton(v-for='n in 4', :key='n', style='height: 30px')
      p.empty-state(v-else-if='!filteredShares.length') {{ shares.length ? 'No shares match the filter' : 'No active shares. Uploads appear here as they arrive.' }}
      .share-list(v-else)
        .share-cols.share-list-head
          span.label-caps Share
          span.label-caps Created
          span.label-caps Expires
          span.label-caps.num Files
          span.label-caps.num Size
          span.label-caps.num Downloads
          span.label-caps Uploader
          span
        .share-cols.share-list-row(
          v-for='share in filteredShares',
          :key='share.sid',
          :class="{ partial: share.partial }",
          @click='openShare($event, share.sid)'
        )
          span.share-id-cell
            span.share-sid {{ share.sid }}
            span.share-key(v-if='share.password', title='Password protected')
              icon(name='fa-key')
            span.badge.badge-warn(v-if='share.partial') uploading
            span.badge.badge-purple(v-if='share.oneTime') one-time
            span.badge.badge-purple(v-if='share.encrypted', title='End-to-end encrypted: downloads from here are ciphertext') e2e
          span.sl-cell(:title='formatDate(share.created)') {{ relTime(share.created) }}
          span.sl-cell(v-if='share.oneTime') on download
          span.sl-cell(v-else, :title='formatDate(share.expires)') {{ relTime(share.expires) }}
          span.sl-cell.num {{ share.files.length }}
          span.sl-cell.num {{ humanFileSize(share.size) }}
          span.sl-cell.num(
            :class="{ tzero: !share.downloads }",
            :title="share.lastDownload ? 'Last download: ' + formatDate(share.lastDownload) : 'Never downloaded'"
          ) {{ share.downloads }}
          span.sl-cell
            span.ip-chip(v-if='share.ip') {{ share.ip }}
            span.tzero(v-else) unknown
          span.sl-actions
            a.btn(:href='share.sid', target='_blank', title='Open download page')
              icon(name='fa-external-link-alt')
            clipboard.btn(:value='shareLink(share.sid)', title='Copy share link')
              template(v-slot:default='{ state }')
                icon(:name="state === 'copied' ? 'fa-check' : 'fa-copy'")
            button.btn.btn-danger(@click='deleteShare(share)', title='Delete share')
              icon(name='fa-trash')

    modal.share-modal(v-if='detailShare', @close='detailSid = null', :has-header='true')
      template(v-slot:header)
        span.share-sid {{ detailShare.sid }}
        small.text-muted  {{ countLabel(detailShare.files.length, 'file') }}, {{ humanFileSize(detailShare.size) }}
      template(v-slot:body)
        ul.share-files
          li(v-for='file in detailShare.files', :key='file.key')
            .sf-main
              strong.sf-name {{ file.metadata.name }}
              small.text-muted(v-if='file.metadata.comment') {{ file.metadata.comment }}
            span.badge.badge-warn(v-if='file.isPartial') uploading
            span.sf-cell {{ humanFileSize(file.size) }}
            span.sf-cell(:title="file.metadata.lastDownload ? 'Last download: ' + formatDate(+file.metadata.lastDownload) : 'Never downloaded'")
              | {{ countLabel(+file.metadata.downloads || 0, 'download') }}
            span.ip-chip(v-if='file.metadata.clientIp', :title="'Uploaded from ' + file.metadata.clientIp + (file.metadata.clientUa ? ' with ' + file.metadata.clientUa : '')") {{ file.metadata.clientIp }}
            span.sf-actions
              a.btn(
                :href='fileLink(detailShare.sid, file.key)',
                :download='file.metadata.name',
                title='Download file',
                @click='confirmOneTimeDownload($event, file)'
              )
                icon(name='fa-download')
              button.btn.btn-danger(@click='deleteFile(detailShare, file)', title='Delete file')
                icon(name='fa-trash')
        .share-history
          span.label-caps Download history
          p.empty-state(v-if='!shareHistory.length') No downloads recorded for this share
          ul.activity-feed(v-else)
            li(v-for='(ev, i) in shareHistory', :key='ev.time + "-" + i', :class='"activity-" + ev.type')
              span.activity-icon
                icon(:name='eventIcon(ev.type)')
              span.activity-desc {{ ev.file }}
              span.ip-chip.ua-chip(v-if='ev.ua', :title='ev.ua') {{ ev.ua }}
              span.ip-chip(v-if='ev.ip') {{ ev.ip }}
              span.activity-time(:title='formatDate(ev.time)') {{ relTime(ev.time) }}

    .panel
      .panel-heading
        strong Recent activity
        small(v-if='loaded && feedEvents.length') {{ countLabel(feedEvents.length, 'event') }}
        small(style='margin-left: auto') refreshes every 30s
      .panel-body(v-if='!loaded')
        .skeleton(v-for='n in 4', :key='n', style='height: 22px')
      .panel-body(v-else-if='!feedEvents.length')
        p.empty-state No activity yet. Uploads and downloads will show up here.
      ul.activity-feed(v-else)
        li(v-for='(ev, i) in feedEvents', :key='ev.time + "-" + i', :class='"activity-" + ev.type', :title='ev.ua')
          span.activity-icon
            icon(:name='eventIcon(ev.type)')
          span.activity-desc
            | {{ eventText(ev) }}
            a.activity-sid(v-if='db[ev.sid]', :href='ev.sid', target='_blank') {{ ev.sid }}
            span.activity-sid(v-else) {{ ev.sid }}
          span.ip-chip(v-if='ev.ip') {{ ev.ip }}
          span.activity-time(:title='formatDate(ev.time)') {{ relTime(ev.time) }}

    .panel
      .panel-heading
        strong Audit log
        small(v-if='loaded && auditEvents.length') {{ countLabel(auditEvents.length, 'event') }}
        small(style='margin-left: auto') logins, settings and admin actions
      .panel-body(v-if='!loaded')
        .skeleton(v-for='n in 3', :key='n', style='height: 22px')
      .panel-body(v-else-if='!auditEvents.length')
        p.empty-state No audit events yet. Logins, failed logins and settings changes appear here.
      ul.activity-feed(v-else)
        li(v-for='(ev, i) in auditEvents', :key='ev.time + "-" + i', :class='"audit-" + ev.type', :title='ev.ua')
          span.activity-icon
            icon(:name='auditIcon(ev.type)')
          span.activity-desc
            strong {{ ev.user || 'system' }}
            |  {{ auditText(ev) }}
          span.ip-chip(v-if='ev.ip') {{ ev.ip }}
          span.activity-time(:title='formatDate(ev.time)') {{ relTime(ev.time) }}

    .panel
      .panel-heading
        strong Authentication
        small(style='margin-left: auto') OIDC changes apply after restart
      .panel-body.auth-settings
        p.text-muted(style='font-size: 12px')
          | Password and OpenID Connect login for this admin panel (any OIDC provider: Authentik, Keycloak, Pocket ID, and others).
          | At least one method must stay enabled. Password changes apply immediately.
        .alert.alert-warning(v-show='auth.restartNeeded') Saved settings differ from the running configuration. Restart the container to apply.

        label.toggle
          input(type='checkbox', v-model='auth.password_login')
          span.toggle-track
            span.toggle-thumb
          | Password login
        .form-group
          label Username
          input.form-control(type='text', v-model='auth.admin_username', spellcheck='false', placeholder='admin')
        .form-group
          label New password
          input.form-control(type='password', v-model='auth.new_password', autocomplete='new-password', spellcheck='false', placeholder='leave blank to keep current')
          small {{ auth.must_change_password ? 'You are using a generated password. Set a new one.' : (auth.password_set ? 'A password is set.' : 'No password set.') }}

        hr.auth-divider

        .form-group
          label External URL
          input.form-control(type='text', v-model='auth.external_url', spellcheck='false', placeholder='https://share.example.com')
          small Public base URL of this service. Used for the OIDC redirect URL below.
        label.toggle
          input(type='checkbox', v-model='auth.enabled')
          span.toggle-track
            span.toggle-thumb
          | OIDC login
        p.text-muted(style='font-size: 11px')
          | Register the redirect URL
          code  {{ redirectHint }}
          |  with the provider.
        .form-group
          label Discovery URL
          input.form-control(type='text', v-model='auth.discovery_url', spellcheck='false', placeholder='https://auth.example.com/application/o/nyshare/.well-known/openid-configuration')
        .form-group
          label Client ID
          input.form-control(type='text', v-model='auth.client_id', spellcheck='false', placeholder='your-client-id')
        .form-group
          label Client secret
          .auth-secret-row
            input.form-control(
              :type="auth.showSecret ? 'text' : 'password'",
              v-model='auth.client_secret',
              autocomplete='new-password',
              spellcheck='false',
              placeholder='leave blank to keep existing'
            )
            button.btn(@click='auth.showSecret = !auth.showSecret') {{ auth.showSecret ? 'Hide' : 'Show' }}
          small {{ auth.client_secret_set ? 'A client secret is saved.' : 'No client secret saved.' }}
        .form-group
          label Session lifetime (days)
          input.form-control.auth-days(type='number', min='1', max='365', v-model.number='auth.session_lifetime_days')
        .auth-actions
          button.btn.btn-primary(@click='saveAuth') Save
          small {{ auth.status }}
        p.text-muted(style='font-size: 11px')
          | Locked out? Set AUTH_RESET=1 in docker-compose.yml and restart: OIDC is disabled and fresh
          | admin credentials are printed to the container output. Remove the variable after signing in.

    dialog.confirm-dialog(ref='confirmDlg', @cancel='answer(false)')
      .confirm-title {{ confirm.title }}
      .confirm-message {{ confirm.message }}
      .confirm-actions
        button.btn(@click='answer(false)') Cancel
        button.btn(:class="confirm.danger ? 'btn-danger' : 'btn-primary'", @click='answer(true)') {{ confirm.action }}
</template>


<script>
  import Clipboard from './common/Clipboard.vue';
  import Modal from './common/Modal.vue';
  import { humanFileSize } from './common/util';

  const RTF = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

  function relTime(ts) {
    const diff = ts - Date.now();
    for (const [unit, ms] of [['day', 864e5], ['hour', 36e5], ['minute', 6e4]]) {
      if (Math.abs(diff) >= ms) return RTF.format(Math.round(diff / ms), unit);
    }
    return RTF.format(Math.round(diff / 1000), 'second');
  }

  const EVENT_VERBS = {
    upload: 'uploaded to',
    download: 'downloaded from',
    archive: 'downloaded as archive from',
    expired: 'expired from',
    deleted: 'deleted from',
  };

  const EVENT_ICONS = {
    upload: 'fa-upload',
    download: 'fa-download',
    archive: 'fa-download',
    expired: 'fa-history',
    deleted: 'fa-trash',
  };

  const AUDIT_ICONS = {
    login: 'fa-sign-in-alt',
    oidc_login: 'fa-sign-in-alt',
    logout: 'fa-sign-in-alt',
    login_failed: 'fa-exclamation-triangle',
    oidc_failed: 'fa-exclamation-triangle',
    settings_changed: 'fa-key',
    share_deleted: 'fa-trash',
    file_deleted: 'fa-trash',
    auth_reset: 'fa-history',
    credentials_generated: 'fa-history',
  };

  const AUDIT_TEXT = {
    login: () => 'signed in with password',
    login_failed: () => 'failed password login',
    oidc_login: () => 'signed in with OpenID Connect',
    oidc_failed: ev => `OpenID Connect sign-in failed${ ev.error ? ': ' + ev.error : '' }`,
    logout: () => 'signed out',
    settings_changed: ev => `changed settings: ${ (ev.changed || []).join(', ') }`,
    share_deleted: ev => `deleted share ${ ev.sid } (${ ev.files } file${ ev.files === 1 ? '' : 's' })`,
    file_deleted: ev => `deleted ${ ev.file } from share ${ ev.sid }`,
    auth_reset: () => 'AUTH_RESET: OIDC disabled, admin credentials regenerated',
    credentials_generated: () => 'admin credentials generated (first launch)',
  };

  export default {
    name: 'Admin',
    components: { Clipboard, Modal },

    data() {
      return {
        db: {},
        events: [],
        auditEvents: [],
        error: '',
        loading: false,
        loaded: false,
        query: '',
        detailSid: null,
        baseURI: document.head.getElementsByTagName('base')[0].href,
        confirm: { title: '', message: '', action: 'Confirm', danger: false, resolve: null },
        auth: {
          enabled: false,
          external_url: '',
          discovery_url: '',
          client_id: '',
          client_secret: '',
          client_secret_set: false,
          session_lifetime_days: 7,
          password_login: true,
          admin_username: 'admin',
          new_password: '',
          password_set: false,
          must_change_password: false,
          restartNeeded: false,
          showSecret: false,
          status: '',
        },
      };
    },

    computed: {
      shares() {
        return Object.entries(this.db).map(([sid, files]) => ({
          sid,
          files,
          size: files.reduce((s, f) => s + f.size, 0),
          downloads: files.reduce((s, f) => s + (+f.metadata.downloads || 0), 0),
          created: Math.min(...files.map(f => +f.metadata.createdAt)),
          oneTime: files.some(f => f.metadata.retention === 'one-time'),
          expires: files.some(f => f.metadata.retention === 'one-time') ? null
            : Math.min(...files.map(f => +f.metadata.createdAt + (+f.metadata.retention * 1000))),
          password: files.some(f => f.metadata._password),
          encrypted: files.some(f => f.metadata.encrypted),
          partial: files.some(f => f.isPartial),
          ip: (files.find(f => f.metadata.clientIp) || { metadata: {} }).metadata.clientIp || '',
          lastDownload: Math.max(0, ...files.map(f => +f.metadata.lastDownload || 0)),
        })).sort((a, b) => b.created - a.created);
      },

      detailShare() {
        return this.shares.find(s => s.sid === this.detailSid) || null;
      },

      // Reaches as far back as the activity log cap (1000 events)
      shareHistory() {
        if (!this.detailSid) return [];
        return this.events.filter(ev =>
          ev.sid === this.detailSid && (ev.type === 'download' || ev.type === 'archive'));
      },

      feedEvents() {
        return this.events.slice(0, 200);
      },

      filteredShares() {
        const q = this.query.trim().toLowerCase();
        if (!q) return this.shares;
        return this.shares.filter(s =>
          s.sid.toLowerCase().includes(q)
          || s.files.some(f =>
            (f.metadata.name || '').toLowerCase().includes(q)
            || (f.metadata.clientIp || '').includes(q)));
      },

      redirectHint() {
        const v = (this.auth.external_url || '').trim().replace(/\/+$/, '');
        return (v || 'https://your-domain') + '/admin/oidc/callback';
      },

      fileCount() { return this.shares.reduce((s, x) => s + x.files.length, 0); },
      totalSize() { return this.shares.reduce((s, x) => s + x.size, 0); },
      totalDownloads() { return this.shares.reduce((s, x) => s + x.downloads, 0); },
    },

    mounted() {
      this.refresh();
      this.loadAuth();
      this._timer = setInterval(() => this.refresh(true), 30000);
    },

    beforeUnmount() {
      clearInterval(this._timer);
    },

    methods: {
      humanFileSize,
      relTime,

      countLabel(n, noun) {
        return `${ n } ${ noun }${ n === 1 ? '' : 's' }`;
      },

      ask({ title, message, action, danger }) {
        return new Promise(resolve => {
          this.confirm = { title, message, action, danger: !!danger, resolve };
          this.$refs.confirmDlg.showModal();
        });
      },

      answer(ok) {
        if (this.$refs.confirmDlg.open) this.$refs.confirmDlg.close();
        if (this.confirm.resolve) this.confirm.resolve(ok);
        this.confirm.resolve = null;
      },

      openShare(ev, sid) {
        // whole-card click, but inner buttons and links keep their own action
        if (ev.target.closest('button, a')) return;
        this.detailSid = sid;
      },

      shareLink(sid) {
        return this.baseURI + sid;
      },

      fileLink(sid, key) {
        return this.baseURI + 'files/' + sid + '++' + key;
      },

      async refresh(silent) {
        if (!silent) this.loading = true;
        try {
          const [dataRes, actRes, auditRes] = await Promise.all([
            fetch('admin/data.json'),
            fetch('admin/activity.json?limit=1000'),
            fetch('admin/audit.json'),
          ]);
          if (dataRes.status === 401 || actRes.status === 401 || auditRes.status === 401) {
            window.location.href = 'admin/login';
            return;
          }
          if (!dataRes.ok || !actRes.ok || !auditRes.ok) {
            throw new Error(`HTTP ${[dataRes, actRes, auditRes].find(r => !r.ok).status}`);
          }
          this.db = await dataRes.json();
          this.events = (await actRes.json()).events;
          this.auditEvents = (await auditRes.json()).events;
          this.error = '';
          this.loaded = true;
        } catch (e) {
          this.error = 'Failed to load admin data: ' + e.message;
        }
        this.loading = false;
      },

      async deleteShare(share) {
        const ok = await this.ask({
          title: `Delete share ${share.sid}?`,
          message: `${this.countLabel(share.files.length, 'file')} will be removed. This cannot be undone.`,
          action: 'Delete',
          danger: true,
        });
        if (!ok) return;
        await this.doDelete(`admin/files/${share.sid}`);
      },

      async deleteFile(share, file) {
        const ok = await this.ask({
          title: `Delete ${file.metadata.name}?`,
          message: `The file is removed from share ${share.sid}. This cannot be undone.`,
          action: 'Delete',
          danger: true,
        });
        if (!ok) return;
        await this.doDelete(`admin/files/${share.sid}/${file.key}`);
      },

      async doDelete(url) {
        try {
          const res = await fetch(url, { method: 'DELETE' });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          await this.refresh(true);
        } catch (e) {
          this.error = 'Delete failed: ' + e.message;
        }
      },

      async loadAuth() {
        try {
          const res = await fetch('admin/auth-config.json');
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          Object.assign(this.auth, {
            enabled: data.enabled,
            external_url: data.external_url || '',
            discovery_url: data.discovery_url || '',
            client_id: data.client_id || '',
            client_secret: '',
            client_secret_set: data.client_secret_set,
            session_lifetime_days: data.session_lifetime_days || 7,
            password_login: data.password_login,
            admin_username: data.admin_username || 'admin',
            new_password: '',
            password_set: data.password_set,
            must_change_password: data.must_change_password,
            restartNeeded: data.enabled !== data.enabled_runtime,
          });
        } catch (e) {
          this.auth.status = 'Failed to load settings: ' + e.message;
        }
      },

      async saveAuth() {
        const a = this.auth;
        if (!a.enabled && !a.password_login) {
          a.status = 'At least one login method must stay enabled';
          return;
        }
        if (a.enabled && (!a.discovery_url.trim() || !a.client_id.trim())) {
          a.status = 'Discovery URL and client ID are required to enable OIDC';
          return;
        }
        if (a.password_login && !a.password_set && !a.new_password) {
          a.status = 'Set a password to enable password login';
          return;
        }
        if (a.new_password && a.new_password.length < 8) {
          a.status = 'Password must be at least 8 characters';
          return;
        }
        try {
          const res = await fetch('admin/auth-config.json', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              enabled: a.enabled,
              external_url: a.external_url.trim().replace(/\/+$/, ''),
              discovery_url: a.discovery_url.trim(),
              client_id: a.client_id.trim(),
              client_secret: a.client_secret,
              session_lifetime_days: a.session_lifetime_days,
              password_login: a.password_login,
              admin_username: a.admin_username.trim(),
              new_password: a.new_password,
            }),
          });
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw new Error(data.message || `HTTP ${res.status}`);
          }
          if (a.client_secret) a.client_secret_set = true;
          if (a.new_password) {
            a.password_set = true;
            a.must_change_password = false;
          }
          a.client_secret = '';
          a.new_password = '';
          a.showSecret = false;
          a.status = 'Saved. OIDC and session changes apply after a restart.';
          // all OIDC changes need a restart, so always show the banner
          a.restartNeeded = true;
        } catch (e) {
          a.status = 'Save failed: ' + e.message;
        }
      },

      async confirmOneTimeDownload(ev, file) {
        if (file.metadata.retention !== 'one-time') return;
        ev.preventDefault();
        const link = ev.currentTarget.href;
        const ok = await this.ask({
          title: `Download ${file.metadata.name}?`,
          message: 'This is a one-time file. Downloading it here consumes the share link.',
          action: 'Download',
        });
        if (!ok) return;
        const a = document.createElement('a');
        a.href = link;
        a.download = file.metadata.name;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      },

      eventText(ev) {
        const subject = ev.file || (ev.files ? `${ev.files} files` : 'share');
        return `${subject} ${EVENT_VERBS[ev.type] || ev.type} `;
      },

      eventIcon(type) {
        return EVENT_ICONS[type] || 'fa-history';
      },

      auditIcon(type) {
        return AUDIT_ICONS[type] || 'fa-history';
      },

      auditText(ev) {
        return AUDIT_TEXT[ev.type] ? AUDIT_TEXT[ev.type](ev) : ev.type;
      },

      formatDate(val) {
        if (!val) return val;
        const dt = val instanceof Date ? val : new Date(val);
        if (isNaN(dt.getTime())) return val;
        const f = d => d < 10 ? '0' + d : d;
        return dt.getFullYear() + '-' + f(dt.getMonth() + 1) + '-' + f(dt.getDate())
          + ' ' + f(dt.getHours()) + ':' + f(dt.getMinutes());
      },
    },
  };
</script>
