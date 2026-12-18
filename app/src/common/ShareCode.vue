<template lang="pug">
  //- Read-only display: one box per character
  .share-code(
    v-if="readonly",
    :class="{ 'share-code--large': large }",
    role="img",
    :aria-label="code.toUpperCase().split('').join(' ')"
  )
    span.share-code-box(v-for="(c, i) in code.split('')", :key="i", aria-hidden="true") {{ c }}

  //- Entry: Reka UI PinInput does typing, backspace, arrows and paste; the
  //- capture-phase paste handler runs first so a pasted link works too
  pin-input-root.share-code(
    v-else,
    v-model="chars",
    :class="{ 'share-code--large': large }",
    :disabled="disabled",
    :data-invalid="invalid ? '' : undefined",
    @paste.capture="onPaste"
  )
    pin-input-input.share-code-box(
      v-for="(n, i) in length",
      :key="i",
      :index="i",
      autocapitalize="characters",
      autocorrect="off",
      spellcheck="false"
    )
</template>

<script>
  import { PinInputRoot, PinInputInput } from 'reka-ui';
  import { SID_LENGTH, extractCode } from './shareCode';

  export default {
    name: 'ShareCode',
    components: { PinInputRoot, PinInputInput },
    props: {
      // display mode
      readonly: { type: Boolean, default: false },
      code: { type: String, default: '' },
      // shared
      large: { type: Boolean, default: false },
      // entry mode
      disabled: { type: Boolean, default: false },
      invalid: { type: Boolean, default: false },
      length: { type: Number, default: SID_LENGTH },
    },
    emits: ['complete', 'change'],
    data() {
      return { chars: [] };
    },
    watch: {
      chars: {
        deep: true,
        handler(chars) {
          const filled = chars.filter(c => c).length;
          if (chars.length === this.length && filled === this.length) {
            this.$emit('complete', chars.join(''));
          } else {
            this.$emit('change');
          }
        }
      }
    },
    methods: {
      onPaste(event) {
        event.preventDefault();
        event.stopPropagation();
        const code = extractCode(event.clipboardData && event.clipboardData.getData('text'));
        if (!code) return;
        this.chars = code.slice(0, this.length).split('');
        const boxes = this.inputs();
        const next = boxes[Math.min(this.chars.length, this.length - 1)];
        if (next) next.focus();
      },
      inputs() {
        return this.$el ? Array.from(this.$el.querySelectorAll('[data-reka-pin-input]')) : [];
      },
      focus() {
        const first = this.inputs()[0];
        if (first) first.focus();
      },
      clear() {
        this.chars = [];
        this.focus();
      }
    }
  };
</script>
