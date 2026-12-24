// SPDX-License-Identifier: GPL-2.0-or-later
import {IconExtension} from './runtime.js';
import {schemaId, options, systemColors} from './options.js';
import {protectFamily, tint} from './tint.js';

export default class AccentIcons extends IconExtension {
    enable() {
        this.startIcons('round-icons@gnome.mmoe.work', {
            kind: 'paint', settings: this.getSettings(schemaId), options,
            system: systemColors(), protectFamily, draw: tint,
        });
    }
}
