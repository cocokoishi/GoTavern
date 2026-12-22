// These capture identities belong to the evidence, never to the active Go runtime pin.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const historicalVersion = '1.19.0';
const historicalDigest = '927ed2d53cddcb828d757171875ee8491391a8d90fa80d06c0b04c893cbf84b6';
const version = '1.19.1';
const upstream = '82b64a45c34facbc98ff4b9f33c067d3ccab6a17';
// filename, observed-byte digest, recorder (null = external observation; no committed recorder).
const captures = [
    ['path-flag-aliases.json', 'bf1711cd40f38a541a75aff57ddb2c93bcb99c29c90ce947b75e1051728c1344', 'tools/record-path-flag-aliases.mjs'],
    ['fresh-config-notice.json', '71cb9115074c3a969815efde2bf519b92dd780ab8a10d526a4a473769fbc62e2', 'tools/record-fresh-config-notice.mjs'],
    ['localized-settings-en_US.json', '2705d0a95e0abde70feea7ad7e4938e45fe642497d579abb214c7acea9e82023', 'tools/record-localized-settings-catalog.mjs'],
    ['localized-settings-sv_SE.json', '6daa22a9641e560c2d38cbcabcad634069f65a7dcbfe49e76983fafb764bc4c4', 'tools/record-localized-settings-catalog.mjs'],
    ['localized-settings-zh_CN.json', '4b0c716975a8519ea931cc030233d35d4ee0e8d372749328e115dea068e9297e', 'tools/record-localized-settings-catalog.mjs'],
    ['localized-settings-zh_CN-mixed.json', '8d793707a5c396b4993136d98a1ba0e8333392191a355b8771c72db9d5748238', 'tools/record-localized-settings-catalog.mjs'],
    ['settings-get.json', '6b7cf5136020d7e6ea093349d119839dc3fb8c43f8aa5dda98a8232e4c07fbd5', 'tools/probe-settings-get.mjs'],
    ['image-metadata-set-thumbnails.json', 'eea9018d2e6327cd67b80a318b6e52d90d40dea0f8a4aabed8afc0350b477d30', 'tools/probe-image-metadata-set-thumbnails.mjs'],
    ['settings-save.json', '41b42aa5ca4b93223ac9247cb86a45640bcfa6bd7a579a9672af04ce67ff8e15', 'tools/probe-settings-save.mjs'],
    ['backgrounds-upload.json', '0dec833c036e92bceee0a841c3fa43283dbaaf0f6995da556350c98c97df9d65', 'tools/probe-backgrounds-upload.mjs'],
    ['backgrounds-all.json', 'e529d63fa8e88523508c65e2886648105fdb8eac59ad2f5701cd08a4dbc717b7', 'tools/probe-backgrounds-all.mjs'],
    ['character-disk-cache.json', '288fa671c01dcf047b642e6a74b7a479dbd47778acf06a1da9e7f29c5ea5cc70', 'tools/probe-character-disk-cache.mjs'],
    ['image-metadata-folder-create.json', '8035512627d17d5ff4594a8d907ab84e8a8eaea3ce45740c0dfe18ab90eed9f0', 'tools/probe-image-metadata-folder-create.mjs'],
    ['image-metadata-folder-delete.json', 'b2e16c84adb8e03433bb957306f25ca613365efbc82e4211e4bb3ba9bd366501', 'tools/probe-image-metadata-folder-delete.mjs'],
    ['image-metadata-folder-update.json', '9e6a00059e4051e54bf3d2611e4bfb7e2c4c0efff5feb09caff09915bb9960fb', 'tools/probe-image-metadata-folder-update.mjs'],
    ['security-settings.json', '6f2da7e47a7f6413a6145c167efae923b091278ef914e815ca0a8ea0828acb65', 'tools/probe-security-settings.mjs'],
    ['backups-chat-get.json', '8a9759a4a08cb20534f08c04d20dafe8fb8d9210fa434965fee9b65997ab756f', 'tools/probe-backups-chat-get.mjs'],
    ['user-storage-roundtrip.json', 'f7258709edf3add63a415e94add9f51fda449b431eafea7234dfce908f79bd98', 'tools/probe-user-store-roundtrip.mjs'],
    ['redirect-aliases.json', '3aa98568c369c30e3a8bffdc5a8ea9b37a931d1bf22c6f414e12b3d2a7a65d81', 'tools/probe-redirect-aliases.mjs'],
    ['commandline-paths.json', 'a5236b225c7e11e665abd9fea5d859d9d3eafc4a0f27821fffcaf4e0e2087dee', 'tools/probe-commandline-paths.mjs'],
    ['public-overrides-migration.json', '3507b34664e432df9dadf5abcdcfc86dd0251eef2fbee9c15f2a6ae5f46106be', 'tools/probe-public-overrides-migration.mjs'],
    ['user-avatar-data-url.json', 'a63a95b17029ff6a1c8bb3875c820c0d0b61ec5ff3f42505a987e811b644133f', 'tools/probe-user-avatar-data-url.mjs'],
    ['account-admin.json', '603454b312125faeb33eb313a09fa8c1199f9a8e2c05b4e502f36078c62e78fd', 'tools/probe-account-admin.mjs'],
    ['account-backup.json', '3fe2a73bada19808b44cfbc89191f44d3ce413d3238a5f4bfcc254b0785913aa', 'tools/probe-account-backup.mjs'],
    ['account-session-ordinary.json', '28469b95bacc43425d6635c0250cb1747b5dbd3e83ab7ed51720283175db4acd', 'tools/account-session-191/record.mjs'],
    ['account-session.json', 'd21794511ecff0244a5a20247186cf1918e2ae2aad00e5cf39e46ce9f38881c9', 'tools/probe-account-session.mjs'],
    ['ui-read-aliases.json', 'b1c8ee801678e986f0077640b383831509ad9d8417a3e1332aeb027876f5f22e', 'tools/record-ui-read-aliases.mjs'],
    ['chats-static-validators.json', '4111b2568a5f1b47d25f3f73720b754ab252b7aae49c902321c72b600de0b305', 'tools/record-chats-static-validators.mjs'],
    ['context-restore.json', '4d6577a9385337f22aaa38032dbae1de5c790895d427ddd9a23d46a1976f2a14', 'tools/scoped/record-context-restore.mjs'],
    ['extensions-discovery.json', 'f12fb40202e61a3a2db9fafb9af526b6700eec77509a881c0256f2c011d955e6', 'tools/probe-extensions-discovery.mjs'],
    ['sentencepiece-ordinary.json', '6d1d443aacf026e0a95831db80c1a84f53c2dd073338e70df7e151572621c6ca', 'tools/record-sentencepiece-ordinary.mjs'],
    ['flat-secret-restart.json', 'f0841e2e61c6df6454dfd808bb7d190eb0641ad3b152fc23dffe4a746a99c060', 'tools/record-flat-secret-restart.mjs'],
    ['owned-attachments.json', '3792aec9b55383d5a8abb5121db3ebaf2ee0d2819060cf17cd41f5650473f81c', 'tools/record-owned-attachments.mjs'],
    ['background-rename-roundtrip.json', 'c8fca8958c8ac60c33d1e28a254caea069317bca1f8d9b7f13a6e19f00955935', 'tools/scoped/record-background-rename-roundtrip.mjs'],
    ['chat-rename-reopen.json', '940ea163af8f1b936e6061e7b7b91431a55dd713a62e1a7c8d3ffe5ac74a1bf4', 'tools/scoped/record-chat-rename-reopen.mjs'],
    ['icon-cache.json', '4284f03b9ed433e84edc3048069b1661fd9b232e3dd210de769346e542ce7909', 'tools/record-icon-cache.mjs'],
    ['group-membership.json', '2dd4b92b85f304aa710dc10e04f2f5320e327ff0586c4b395a1708cb9a01d25d', 'tools/scoped/record-group-membership.mjs'],
    ['world-import-edit.json', '3555882b488ab957bdb404ff772f0ee7ffdd420b02d29ed76535d51c7d296f25', 'tools/scoped/record-world-import-edit.mjs'],
    ['sprites-list-ordinary.json', '5ad8846f849128f63a4f031d32161414447793b5a70a86ac3a0df0545367cccf', 'tools/record-sprites-list-ordinary.mjs'],
    ['sprites-delete-ordinary.json', '015e103baa57bf524903b7c35fa5e5c7698ab9061eb382026a1d76bbfc40e035', 'tools/record-sprites-delete-ordinary.mjs'],
    ['character-duplicate-ordinary.json', '58ebecd61a5e0df0381a1f061801fad2007d7c6dc4b63b2827ee300d7b2a490c', 'tools/record-character-duplicate-ordinary.mjs'],
    ['reasoning-recreate.json', '289c5717a2fabc32ad10445005944ceafd3776cec7066d67ce60aeb164642b7e', 'tools/scoped/record-reasoning-recreate.mjs'],
    ['background-folder-membership.json', '7ae78a92ded82fdc88ca8084e70a8e396af0fb22446166492d2b1534724e6677', 'tools/scoped/record-background-folder-membership.mjs'],
    ['css-edit-validators.json', '88e26bdb77d41c00e3653f719579abd422767579c93dabd461ec0d2fab731226', 'tools/record-css-edit-validators.mjs'],
    ['chat-backup-retention.json', '1c79f9ea3faf0148d16265dd6973f8521f15655358ff397b453eeedc89ca42ce', 'tools/scoped/record-chat-backup-retention.mjs'],
    ['chat-transcript-export.json', 'a3db4cbfbe93c3247fc1808831c530d78898da31f31a5515cd8d74a4f04e0c00', 'tools/scoped/record-chat-transcript-export.mjs'],
    ['group-chat-export.json', '80ed251fc0224dc942db4d458c732f519f86954d033e9d3f671848f87e742401', 'tools/scoped/check-group-chat-export.mjs'],
    ['quick-reply-context-link.json', '2b4fb9405abfdf23d450de0b2676a5c4f71c52b020d854f4705e424eaabe13df', 'tools/record-quick-reply-context-link.mjs'],
    ['compression-brotli.json', '4238ab5031c04bd621c84a6d4fb575991b7dc5a5002c5cd9c7d2ed5334b9dc40', 'tools/scoped/record-compression-preferences.mjs'],
    ['proxy-compression.json', '2618786bafe80f983e010909283ea018d8af58b359063c08975a864c58aaae02', 'tools/scoped/record-proxy-compression.mjs'],
    ['compression-preferences.json', '35157dbf38ae75f62c8cc913ac8f5a3dcf3fd08525ca81a8298e586d04a3eb6c', 'tools/scoped/record-compression-preferences.mjs'],
    ['chat-filename-clock.json', '432c44bb252aa2780d101c4b3dd84b597819e1960d946a846c2dec69c2be424c', 'tools/record-chat-filename-clock.mjs'],
    ['stats-disabled-extensions.json', 'aaab561304a93c52167e0dd7fd99cbee6d95bf7f02404347c5ef06b1c2f24887', 'tools/scoped/record-stats-disabled-extensions.mjs'],
    ['chat-backup-boot.json', 'ff5b593a83724285a7a212862fac0281d9442d8f85bdcf8679da99a7dfd41a8e', 'tools/scoped/check-chat-backup-boot.mjs'],
    ['repeat-chat-upload.json', 'f6bfe8b40a5b6e352812b365feb578cd8656d0603991944f87ab106491744dec', 'tools/scoped/record-repeat-chat-upload.mjs'],
    ['extension-config-restart.json', 'c63c458775cb022ed92d7b1830ce0d079b65937a4076f1471f58d59315cabd68', 'tools/scoped/check-extension-config-restart.mjs'],
    ['character-tag-rename.json', 'd7f8dd02d2503ad0eba1e9e0dbee3658f55b7789022ab711ea8e9f604152d4d3', 'tools/scoped/record-character-tag-rename.mjs'],
    ['lib-method-validators.json', '6a52004f5dae6e88215076b41405fac160256c277300745080b11b4b9cf1b514', 'tools/record-lib-method-validators.mjs'],
    ['admin-delete-lifecycle.json', '1e381554fab53c68580b2640004e6a84cfb25f06e9e8df9d5a75692435651b28', 'tools/scoped/record-admin-delete-lifecycle.mjs'],
    ['theme-selection.json', '571cf8ef6662d70e4e39cf6322b6b03cf3de171451d36d3562fb68c9e968191b', 'tools/record-theme-selection.mjs'],
    ['background-rename-conflict.json', '16eed946a019aaf751e2e437a7cace1fd47b6e5191891bbc93a278e1cc827680', 'tools/scoped/record-background-rename-conflict.mjs'],
    ['quick-reply-v2.json', 'ea5a201639f3284a226f9eeffdd7f3568d3cf0bc8ebe64b72e358812f2aa47ee', 'tools/scoped/record-quick-reply-v2.mjs'],
    ['background-folder-picker.json', '056013e3f2d87a4379568d0f92dbda4f13a6d3606ebc8286d010801f9d9bd0f3', 'tools/record-background-folder-picker.mjs'],
    ['preset-category-isolation.json', '601e890906f7a45ddcb68676e51a43b0a467ab10225ad3a97276272a8cca81fb', 'tools/record-preset-category-isolation.mjs'],
    ['profile-settings-catalog.json', '9783cc03e1bb0143897be18ff64ce2651b583c86b2eaf27ef1ff8409b9977d1e', 'tools/record-profile-settings-catalog.mjs'],
    ['stats-replacement.json', '73361180503990e707edeb7da6425d30a4b87f0c1cd1c47e99b5166968565797', 'tools/record-stats-replacement.mjs'],
    ['parsed-theme-export.json', '519307070f8f163392e2ed6cb528c22523a65f157345ba08695d6bec996eb67d', 'tools/record-parsed-theme-export.mjs'],
    ['preset-save-slash.json', '7d401619fecbe46afb3043dd59c83218f562804c8830a5e0f37cbc14f933847c', 'tools/record-preset-save-slash.mjs'],
    ['background-folder-edit.json', 'd8fc0b4bfbb04b0ad591ea7fd9e172b9c9fa7d2bf817a1d79e1879950fe4d233', 'tools/record-background-folder-edit.mjs'],
    ['css-overlay.json', '286257338dc10e3ed12b4d7f06f54c03fe284107066a83dcfc291eca358cb903', 'tools/record-css-overlay.mjs'],
    ['backgrounds-ordinary.json', 'e10d7a2ededbca8337060300bfd2ecf71c1e81e4c342cf6c235f010289c0b381', 'tools/record-backgrounds-ordinary.mjs'],
    ['quick-replies-ordinary.json', '903919ebe918d036655588f271b4a4d6d59ca7e5dd4c97e8300b712c18ae74a0', 'tools/scoped/record-quick-replies-ordinary.mjs'],
    ['chat-backup-retrieval.json', '520fcf0c1c53b17871fe40533f215d4bfdfe5aa922d511dd68c08e44dcdf77a2', 'tools/record-chat-backup-retrieval.mjs'],
    ['theme-edit.json', '63ceba0c2a511699659bf0f5dbefd843555014e1e848a3cd993598f427f5d6d5', 'tools/record-theme-edit.mjs'],
    ['character-cache-reopen.json', '71181299e77b75cc7f834d7438afb5c5f3f25182e6bdcebc6e1d0c53e1752254', 'tools/record-character-cache-reopen.mjs'],
    ['moving-ui-ordinary.json', '74b6fec90c2c5f61978ad53979333164f0367d861e1117aa2d91255c792833f4', 'tools/scoped/record-moving-ui-ordinary.mjs'],
    ['heartbeat.json', '20f6a9d2bf15a1a42d1e2d2c4ba904e5cf9ee26bcdf14e12b1b768b7a12a9ece', 'tools/probe-heartbeat.mjs'],
    ['app-basic-auth.json', '8cbbc9a2e402c1dc42762fe21f8835eb4a6e6424ee48a0be7d3fa147956efcca', 'tools/record-app-basic-auth.mjs'],
    ['avatars-get.json', '441a4f8dcfd9549bd893d530e4992a9b3ee74830aa5dd671aca4fe8754d86df3', 'tools/probe-avatars-get.mjs'],
    ['basic-auth-scope.json', 'e17dcf9b66f6a0b5d80bbd097194ca29ed07898e6d784b49f08526f35515b29b', 'tools/record-app-basic-auth.mjs'],
    ['chat-branch-parent.json', '9d89e5f30fc5fc72662a7457676e1ab88abb4653b32fbf2e3d22163c25ea7a55', 'tools/scoped/record-chats-ordinary.mjs'],
    ['chat-branch-snapshot.json', '7f240fdd0b7cdb16b936a70ce803ee0102548c205c69fffdf6c3379df0f70a98', 'tools/scoped/record-chats-ordinary.mjs'],
    ['chats-ordinary.json', '6c9c6aaadb435918f7a722248366da81c2945245dda8d73841e982824162f6cf', 'tools/scoped/record-chats-ordinary.mjs'],
    ['charx-repeat.json', '1dc987e40e6f99bad461ac98c02173b177a8a200b7917a96e1417cabd5c55c36', 'tools/probe-characters-import.mjs'],
    ['config-duplicate-key.json', 'b7605d817ba8b30e20b0dc437c1ccabe39f11a9be84dc13041920f2577047762', 'tools/probe-config-duplicate-key.mjs'],
    ['config-init.json', '7f5577c5996b704e4c5a408b406f3c499d279f074948cbd41df866f77f588be2', 'tools/probe-config-init.mjs'],
    ['custom-404.json', '3952bd34b2a6076f13dd943f11faf60fbe209916276fdc6f3c6fc59dbfdc4d39', 'tools/probe-node-reference.mjs'],
    ['fresh-start.json', 'a80f6991733e85d18bafffd7c6ea3ca30277e67d8b29608679a847201103d7f5', 'tools/probe-node-reference.mjs'],
    ['group-lifecycle.json', '1595372874ec0d972cf03b7ca5504d91bf5d7cf0c65a818930f5d065c05bc772', 'tools/record-group-lifecycle.mjs'],
    ['horde.json', '84bc0f1b3a73f830372098c7daabbd9e660f1445215e573158d4d278d284ef3a', 'tools/probe-horde.mjs'],
    ['version-wire.json', '606cb0935d2864e02c1dc1b8090aed1639506be5d889b29f57fb4b98135993ce', 'tools/record-version-wire.mjs'],
    ['settings-roundtrip.json', '80f9c59116b7b345087bde8e7e9ed1582e7623695fbb8f2778bb8d4a164ee32f', 'tools/record-settings-roundtrip.mjs'],
    ['local-tiktoken.json', '1d9db7d7baf5fe7cca5578c9810e7124da6776414ec966bcc822c4ba822d0f85', 'tools/record-local-tiktoken.mjs'],
    ['presets-ordinary.json', 'a7320abdc2d67128a95b03f567272142a2b522a53529801f14d991a6c7212eef', 'tools/scoped/record-presets-ordinary.mjs'],
    ['secret-lifecycle.json', 'ac5c7348112df60f1c97e418bd8f4d16c0a470203197b7c84d4ce4fde8b45869', 'tools/record-secret-lifecycle.mjs'],
    ['gallery-ordinary.json', '1b9bee0621237343278d229c473342b117ec5f218f6d8dd166dbb1dcbc04f141', 'tools/scoped/record-gallery-ordinary.mjs'],
    ['gallery-import-order.json', 'a38569045916bd24efb8b2e3744d46adc78ba2591752066d6e7c0e13cc3dcdc9', 'tools/record-gallery-import-order.mjs'],
    ['gallery-gif-reopen.json', '36caabc305b7b279931668799f7e9bfcf5bff52b526fce275ee1750bd9c0cb35', 'tools/scoped/record-gallery-gif-reopen.mjs'],
    ['avatar-image-reopen.json', '7db6bb6fba01643b0869e08fc8be66c22a0d1b5fdf8b3bcd4e75928814768f2c', 'tools/scoped/record-avatar-image-reopen.mjs'],
    ['loopback-sse.json', '6322cff55cb1c7ef09cacaeeee5105914919fa06eca3442706d90276b3311837', 'tools/record-loopback-sse.mjs'],
    ['vector-maintenance.json', 'ea262983a15bc50fb6343cdd2c5340ad94671e53ba9daebf4abacb541efd3585', 'tools/record-vector-maintenance.mjs'],
    ['extension-metadata.json', '0ea6d4ae6883eafc9b578b8b3afc7a0b8e1d45ebc74f7b54516f92fe87ccf7f1', 'tools/scoped/record-extension-metadata.mjs'],
    ['loopback-json-completion.json', '9692aea05e229c24b8bfb0d9067684a84ee824e963fa539d74c00432453f4bbd', 'tools/record-loopback-json-completion.mjs'],
    ['byaf-icons.json', '0c12c7954191bfed6f1878b976ce5b1492570e163711b22dfead92b6d7f104f9', 'tools/probe-characters-import.mjs'],
    ['access-log-migration.json', 'a73e9a5e4bfb60009301a0180880c330ad1022a1837833f86ab19e9edfa158d0', 'tools/probe-access-log-migration.mjs'],
    ['access-log-normal.json', '748a72f1d58d9959421cd57bda307069defe7ca0c5c5629385d87eb1faf8a261', 'tools/record-access-log-normal.mjs'],
    ['heartbeat-block.json', '9fb0edfcc1f0e5223bf504a7bf11cfc314de2d31a1b6d75e4613d1ac022a1393', 'tools/record-heartbeat-block.mjs'],
    ['settings-backup.json', 'bf24718dff8660ebb48aec0ae0c70132e9184ffb8beb21cc3a917308a58e029d', 'tools/probe-settings-backup.mjs'],
    ['system-prompt-migration.json', '35fb6671237054e278475ed9bc8b0cdf6db7e3469961ac197d779894e33f0fb6', 'tools/probe-system-prompt-migration.mjs'],
    ['group-metadata-migration.json', '2f81bf6ad2b8033cd3afb52c752c359ab487239d58fa2f033d1aed0ad744b6dc', 'tools/probe-group-metadata-migration.mjs'],
    ['user-data-migration.json', 'd556ada24bdbf2b8dffe9f6648f7f0136bb14f9d19ee574ae4f1dc92b2aa93d9', 'tools/probe-user-data-migration.mjs'],
    ['upload-cleanup.json', '1324c22fcc52e714e1d029080e701b46c687ad76bcd89dea3257e94b7cd7302d', 'tools/probe-upload-cleanup.mjs'],
    ['settings-snapshots-ordinary.json', '47f664207c965beade655b69db949b43036a432f3c9aeaca52bef40c05fc3303', 'tools/record-settings-snapshots-ordinary.mjs'],
    ['server-protocols.json', '90280acd6ad43966381f58e42e3faa56dc17899dcd0bde2ade93cf06656ba12a', 'tools/probe-server-protocols.mjs'],
    ['compression-ordinary.json', 'e2fe9516da4bb6e82f0e1f2c0581e37dc06b36afad3a62b8cbc445aeb2a382f5', 'tools/scoped/record-compression-ordinary.mjs'],
    ['cookie-secret.json', 'a766bb4a92bbe6c8cac0eccc99e4ad56f275b5b435df6ffd602391c3f1bdb467', 'tools/probe-cookie-secret.mjs'],
    ['stats-init.json', 'fb2415add31d927e7f1362fc18599756f35716661a3db62eab652a70bcff487a', 'tools/probe-stats-init.mjs'],
    ['worldinfo-ordinary.json', 'b4419a10b1b68d07b2501dedb73fc6da7722060152c7da96da93a74df176bef3', 'tools/probe-worldinfo-routes.mjs'],
];

// Additional scoped observations of the old release are not part of the sealed flat-file rollup.
const scopedProfiles = [
    { version: historicalVersion, upstream: '06bde939fb1e9c4c8d8641d810f0a916b5bce127', captures: [
        ['ui-read-aliases.json', 'c75adc5c93640fe4f4bae0ed8fa5fd3908ea662c7de2d1038ee71ef06d2514d0', 'tools/record-ui-read-aliases.mjs'],
        ['chats-static-validators.json', '896440ffb4c5cc36368f2732a3b73ce7b8c9a156216108e1bb890f346f7eb99b', 'tools/record-chats-static-validators.mjs'],
        ['context-restore.json', 'a38d30a75c153a0039eff0c69bf25b291a3c04b28f344ae773a215e27e00bbfd', 'tools/scoped/record-context-restore.mjs'],
        ['sentencepiece-ordinary.json', 'ec2aa6e8a55123622e38e2e1272835204422b0513414d1cc475982b97aea0958', 'tools/record-sentencepiece-ordinary.mjs'],
        ['flat-secret-restart.json', '3e99153a075f25c254a5922c2186219ddd6788e0f95c12cc55fd678cd4a76aff', 'tools/record-flat-secret-restart.mjs'],
        ['owned-attachments.json', '65946e5cc81a940ea036e6c591dd502e7b997d994eca211875fc5ceb2762b799', 'tools/record-owned-attachments.mjs'],
        ['background-rename-roundtrip.json', '1c3be6ef8e5d1a54915f64afc2da2f3b38180ece11ecae7f8a9d3145ef1f6ddd', 'tools/scoped/record-background-rename-roundtrip.mjs'],
        ['chat-rename-reopen.json', 'a2413b02be06c089bb0b4e529e55953a6843ca5c8f533326bc6af8e83a4ad834', 'tools/scoped/record-chat-rename-reopen.mjs'],
        ['icon-cache.json', '8f490bf9b8fde67741e0c38d5d0790899e7c419df326ebfdda1eabb45cdf29e8', 'tools/record-icon-cache.mjs'],
        ['group-membership.json', '8c8ed6e6668c8d8a050539937d0da479d4efcfbbbf529c77fcf383d4aff78085', 'tools/scoped/record-group-membership.mjs'],
        ['world-import-edit.json', '162df1c3e1aa676da612c9e4f126018919fe706c67cc1171d01b9ae3532f412b', 'tools/scoped/record-world-import-edit.mjs'],
        ['sprites-list-ordinary.json', '7c29ba2b5a36642b8a93caa98a1777250be4eef54e3b79ae6a989b563d024fc6', 'tools/record-sprites-list-ordinary.mjs'],
        ['sprites-delete-ordinary.json', 'b036a63a642aa710bb7ef9c089a152504e87fca8c6533c9863c932932bb71e7c', 'tools/record-sprites-delete-ordinary.mjs'],
        ['character-duplicate-ordinary.json', 'db689d8ce8dd43ced519f3fb5ce4c36637d578dc0e9e585bb5ccb49a9d100260', 'tools/record-character-duplicate-ordinary.mjs'],
        ['reasoning-recreate.json', 'a7ddc77ab4e4440987cebb38fd034d5c5e94fa76a947e47f595f37903a32bd07', 'tools/scoped/record-reasoning-recreate.mjs'],
        ['background-folder-membership.json', '94bd7b45c8562f4282b37a6aeea45bc0007b37e9138e37d5a6f88e3c598232bd', 'tools/scoped/record-background-folder-membership.mjs'],
        ['css-edit-validators.json', '143aae8f5346315d7d683258b95c4148abea47add48fcc44959b4e075ef31b06', 'tools/record-css-edit-validators.mjs'],
        ['chat-backup-retention.json', '659319b8a239ce7f3f4b98d73397f25d7294c954ec1a85d65d3738341c797341', 'tools/scoped/record-chat-backup-retention.mjs'],
        ['chat-transcript-export.json', '3954395e79b7071ddb7f9c9f80b08682db278ec92c3bf8909c663efd636e4ac0', 'tools/scoped/record-chat-transcript-export.mjs'],
        ['quick-reply-context-link.json', '79acae5c515c1d9d310fa138fef2168a5706911ed3793cb44700b9ffe5014ce6', 'tools/record-quick-reply-context-link.mjs'],
        ['compression-preferences.json', 'df4160ff345541fdacf00aa4f7d8d6ab2d37fcc73e1bf1e8d4e3113c9dbc057b', 'tools/scoped/record-compression-preferences.mjs'],
        ['chat-filename-clock.json', 'c1f7f63286d549ac4081fa32eb5e112b748da376397a30e71693bfad1418d2eb', 'tools/record-chat-filename-clock.mjs'],
        ['stats-disabled-extensions.json', 'd22131f55ad36a9b97afeea67f328b25b17c1335fad8a4db7948c29931424939', 'tools/scoped/record-stats-disabled-extensions.mjs'],
        ['lib-method-validators.json', '01497d2cc1be86e9aa99870b698ee90e95d9a99014f031f4d8b49861b29b051d', 'tools/record-lib-method-validators.mjs'],
        ['admin-delete-lifecycle.json', '3fa85b88fde64fa52b371c6cf9e96f11cb483fcb836d9bd40f736903abd3340f', 'tools/scoped/record-admin-delete-lifecycle.mjs'],
        ['theme-selection.json', 'ee80fa6108780ff87875bfe1b9e6ac43099e123fb43b9625f4fafa163257f0f6', 'tools/record-theme-selection.mjs'],
        ['background-rename-conflict.json', '5e80b7038acbd64f34e199ff33b8843c578f4be16411dbed7bf7e31448df0a4c', 'tools/scoped/record-background-rename-conflict.mjs'],
        ['quick-reply-v2.json', '5e6287dd92e21c2d8de8ac8eb727ed7693c1dbd0a12c8b052c3e9b3efffa8c61', 'tools/scoped/record-quick-reply-v2.mjs'],
        ['background-folder-picker.json', 'c482fafee94963f77dc2ded9b1768c532bd5dfc6452356995ba6522815fd326f', 'tools/record-background-folder-picker.mjs'],
        ['preset-category-isolation.json', '1a4cd021f53b5dc5172577d272b6eb4baf3da2c96d44dedd2c37260cddb646e0', 'tools/record-preset-category-isolation.mjs'],
        ['profile-settings-catalog.json', '9a66967d41aa50afd61c0d5dc15d55e63f6751f42946b754152ef7882dded57f', 'tools/record-profile-settings-catalog.mjs'],
        ['stats-replacement.json', '94fa222a628142db9b8218829efc37a2518584933368d21b7b605762d16aa001', 'tools/record-stats-replacement.mjs'],
        ['parsed-theme-export.json', '5959020c763340bedbb8ffae174c3f8d856c456e3bb90a4b13db01ff02c966f1', 'tools/record-parsed-theme-export.mjs'],
        ['preset-save-slash.json', '526699737e58013f14d6db9dd5c2a66dd91b720fe6fd700f5c0ecae70096aadd', 'tools/record-preset-save-slash.mjs'],
        ['background-folder-edit.json', '29cb4442582e1cdfd7d63027259e2d0a003c536dc3989bf2f2efdda13d0df101', 'tools/record-background-folder-edit.mjs'],
        ['css-overlay.json', '842ac1f29c3fe0fea9e8c7eb0a852554bdfa5f0f3a27132e19f6937433f51899', 'tools/record-css-overlay.mjs'],
        ['backgrounds-ordinary.json', 'deb2974d00580b98b0a40cb389c1a41bf578f1ce21fa531ee463bb7835fe99cc', 'tools/record-backgrounds-ordinary.mjs'],
        ['quick-replies-ordinary.json', '19ca979149903dfd1a8ee43548f0d878ceccbe01433991a2020864cd934f684c', 'tools/scoped/record-quick-replies-ordinary.mjs'],
        ['chat-backup-retrieval.json', 'bf633dd7efb4cd436869cf988fbef729d3ae4d77b27145179553e7d146b95112', 'tools/record-chat-backup-retrieval.mjs'],
        ['theme-edit.json', '485765818bbdfe6ae884896d969492c44194600b39969837942f23cc3407ea46', 'tools/record-theme-edit.mjs'],
        ['character-cache-reopen.json', '64250ba663eb16c7c486303a781a582077dd97ca883b25966b3c387ffe53d6cb', 'tools/record-character-cache-reopen.mjs'],
        ['moving-ui-ordinary.json', '9ee5dbdcfd6bb02f73ed7284209e4c395371272733c4ed32b308b19e7a57ec5f', 'tools/scoped/record-moving-ui-ordinary.mjs'],
        ['settings-snapshots-ordinary.json', 'b4b7407f4a249a8fbfe31d890e0749582b63ea125e458725124f975ee1b9b609', 'tools/record-settings-snapshots-ordinary.mjs'],
        ['compression-ordinary.json', '501ee37060eeaa9b81759e50d51af140d0fa0849555ac8e26432aeb86ff8ac12', 'tools/scoped/record-compression-ordinary.mjs'],
        ['app-basic-auth.json', 'f273d5d51fa0fa1eb72bcab40896ed3ba0491e2333a93dd141a29c07a25893ec', 'tools/record-app-basic-auth.mjs'],
        ['version-wire.json', '41a72465e3a85eafafc11afac202d8978c28bef886a956ea99522a7635932e40', 'tools/record-version-wire.mjs'],
        ['group-lifecycle.json', '526eba4b2416c3908eb910411e03a59a511f05429fb3488eb7b0511f76736a0e', 'tools/record-group-lifecycle.mjs'],
        ['chat-branch-parent.json', 'ea94090c2368fa41e1824f56464d2acbef0e86781fd554dc2921c745ffc9244e', 'tools/scoped/record-chats-ordinary.mjs'],
        ['chat-branch-snapshot.json', '225e60854d1aab8616ca964175a449250477045fafe4668776f53cad60a77a5d', 'tools/scoped/record-chats-ordinary.mjs'],
        ['chats-ordinary.json', '00374ed5baacf575ccf4e85c7f47d81ff8eeeee1f11bb68be8fd8b684eba92a6', 'tools/scoped/record-chats-ordinary.mjs'],
        ['settings-roundtrip.json', '8bd4bef1d9f6fd63759b43ab609e9000fa4c5a6471fe2502c8c25a7877272ae4', 'tools/record-settings-roundtrip.mjs'],
        ['local-tiktoken.json', 'b63275b14e3649920c9b355b5dba23ef6a0c94c8c96fa030b5e5b46893cf80b3', 'tools/record-local-tiktoken.mjs'],
        ['presets-ordinary.json', 'afc79d582e1ae6f0806b7812e0e493caad7fff4a2cf706b87094aec4ef3ab57e', 'tools/scoped/record-presets-ordinary.mjs'],
        ['secret-lifecycle.json', '74cb45ae9e8bf945f25398045ae6b4a9ee455eb7f50ecd36a65eabd4a09fcb8c', 'tools/record-secret-lifecycle.mjs'],
        ['gallery-ordinary.json', '7beb2e3e9c03764b3563b0a6460416d31d1ab6176a16b762c81ac56f4cba20ff', 'tools/scoped/record-gallery-ordinary.mjs'],
        ['gallery-import-order.json', 'c282e7decc5a977e467909619c7031bdbfaaea67ffa301dfcf637c206ad0781d', 'tools/record-gallery-import-order.mjs'],
        ['gallery-gif-reopen.json', '4649509affa0c058a952d4b32979d0f11018fe9b94b36909e261cbd1b739cfb7', 'tools/scoped/record-gallery-gif-reopen.mjs'],
        ['avatar-image-reopen.json', '0d5b7ff8aff5b1d147ca288cbb583a9dc09711d4d5d4e8cde7f88bc5fcacc474', 'tools/scoped/record-avatar-image-reopen.mjs'],
        ['loopback-sse.json', '9f01690cf695712c7c588dae1d9852a1f71f493a773385045028fa0a37c213d3', 'tools/record-loopback-sse.mjs'],
        ['vector-maintenance.json', 'a4137ffe40cce5005b17a98c13e7227c377305e69c6661f6ecb3491b020ae359', 'tools/record-vector-maintenance.mjs'],
        ['extension-metadata.json', '093f4f18915dc29ac2d99a08587c1d3aedb964594b7bed492aac53a0e1bbed40', 'tools/scoped/record-extension-metadata.mjs'],
        ['loopback-json-completion.json', '972f9c82403b737b2c66d103daa7806338b4a44db79c3ee614bf2524205be37e', 'tools/record-loopback-json-completion.mjs'],
        ['byaf-icons.json', '2bfe66233b5649cd381205ca7da623093d1d5698bddc147e11766188b466005a', 'tools/probe-characters-import.mjs'],
        ['access-log-normal.json', '75f31a64eeb1112413f6642839a531d6e1b78ad8dff9b2425dc37961b96ca2f5', 'tools/record-access-log-normal.mjs'],
        ['heartbeat-block.json', '28ff7aef62e74154d12c1a2652a6d85a544db6f555f42aac4207c26982fd2331', 'tools/record-heartbeat-block.mjs'],
    ] },
    { version, upstream, captures },
].map(p => ({ ...p, captures: p.captures.map(([name, sha256, recorder]) => ({ name, sha256, recorder })) }));

// Only the named raw recorder uses this independently observed historical wire shape.
export function matchesEvidenceIdentity(name, recorder, value, version, upstream) {
    if (name === 'ui-read-aliases.json' && recorder === 'tools/record-ui-read-aliases.mjs') return value.version === version && value.pin === upstream;
    if (name === 'css-overlay.json' && recorder === 'tools/record-css-overlay.mjs') return value.version === version && value.commit === upstream;
    if (name === 'icon-cache.json' && recorder === 'tools/record-icon-cache.mjs') return value.version === version && value.commit === upstream;
    if (name === 'theme-edit.json' && recorder === 'tools/record-theme-edit.mjs') return value.version === version && value.pin === upstream;
    if (name === 'basic-auth-scope.json') return value.upstream === upstream;
    return value.baseline?.version === version && value.baseline?.commit === upstream;
}

export function checkEvidence(root) {
    const dir = path.join(root, 'tests/oracle');
    const errors = [];
    const bad = (subject, message) => errors.push({ code: 'evidence-profile', subject, message });
    const entries = readdirSync(dir, { withFileTypes: true });
    const history = entries.filter(e => e.name.startsWith('sillytavern-' + historicalVersion + '-') && e.name.endsWith('.json')).map(e => e.name).sort();
    const hashFile = file => lstatSync(file).isFile() ? digest(readFileSync(file)) : 'not-a-regular-file';
    // Equivalent to LC_ALL=C sha256sum sillytavern-1.19.0-*.json | sha256sum in tests/oracle/.
    const rollup = history.map(name => hashFile(path.join(dir, name)) + '  ' + name + '\n').join('');
    if (digest(rollup) !== historicalDigest) bad(historicalVersion, 'historical file list or observed bytes changed; do not repoint these captures');
    const versions = new Set(scopedProfiles.map(p => p.version));
    for (const e of entries) if (/^\d+\.\d+\.\d+/.test(e.name) && !versions.has(e.name)) bad(e.name, 'unregistered version directory');
    for (const { version, upstream, captures: rows } of scopedProfiles) {
        const scoped = path.join(dir, version);
        if (!existsSync(scoped) || !lstatSync(scoped).isDirectory()) {
            bad(version, 'missing scoped evidence directory');
            continue;
        }
        const names = new Set(rows.map(row => row.name));
        if (names.size !== rows.length) bad(version, 'duplicate scoped owner');
        for (const e of readdirSync(scoped, { withFileTypes: true })) {
            if (!e.isFile() || !names.has(e.name)) bad(version + '/' + e.name, 'unregistered scoped entry or not a regular file');
        }
        for (const { name, sha256, recorder } of rows) {
            const file = path.join(scoped, name);
            if (recorder && (!existsSync(path.join(root, recorder)) || !lstatSync(path.join(root, recorder)).isFile())) bad(name, 'missing recorder: ' + recorder);
            if (!existsSync(file) || hashFile(file) !== sha256) { bad(name, 'missing capture or observed bytes changed'); continue; }
            const value = JSON.parse(readFileSync(file, 'utf8'));
            const matches = matchesEvidenceIdentity(name, recorder, value, version, upstream);
            if (!matches) bad(name, 'fixture upstream identity does not match evidence profile');
        }
    }
    return { historicalVersion, historicalFiles: history.length, historicalDigest, version, upstream, captures: scopedProfiles.find(p => p.version === version).captures, scopedProfiles, errors };
}
