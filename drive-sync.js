/* GeunLog Drive sync for the verified owner and the synthetic pilot. */
const GeunLogDrive = (() => {
  'use strict';
  const scope = 'https://www.googleapis.com/auth/drive.file';
  const fileName = 'GeunLog_분석용.json';
  const key = 'geunlog-drive-binding-v1';
  const notesKey = 'geunlog-drive-measurement-notes-v1:';
  const stopKey = 'geunlog-drive-stopped-v1';
  const invalidKey = 'geunlog-drive-invalid-binding-v1';
  const ownerConfig = /* PILOT_CONFIG */ {"inviteHash":"7c32da3080b784c96f57b1fb132567e0116eb476ca1e6bda424f39d90d5fed2a","accountHash":"e5bb838774032eac65bd5438f8cb593a5d1e1cb375109b12b0b5ded76409bb11","origin":"https://geunlog.github.io","clientId":"124162939316-2gk5s92dq7ga18urqsrmpepo93psj5fn.apps.googleusercontent.com","ownerFileHash":"3b807172be9c4a87d36dc49d80b0acf6fbc7d0c62d7dc50016793944af3feb17"};
  const fields = 'id,name,mimeType,ownedByMe,owners(permissionId),parents,driveId,trashed,shared,capabilities(canEdit),appProperties,sha256Checksum,version';
  const codes = {
    off: '꺼짐', consent: '전송 동의 필요', auth: '재인증 필요', ready: '변경사항 대기',
    offline: '오프라인 · 로컬에만 저장됨', done: '동기화 완료', busy: '동기화 중',
    binding: '연결한 계정과 플랜을 확인해주세요.', remote: '파일 또는 권한 확인 필요',
    empty: '최근 운동·체형 기록이 없어 동기화를 건너뛰었어요.',
    duplicate: '이 계정에 동기화 파일이 이미 있어요. 처음 연결한 브라우저에서 사용해 주세요.',
    race: '파일이 외부에서 바뀌었어요. 동기화를 중지했어요.', retry: '잠시 후 다시 시도합니다.',
    failed: '동기화에 실패했어요. 로컬 기록은 계속 사용할 수 있어요.',
    unsupported: '이 브라우저에서는 안전한 동기화를 사용할 수 없어요.'
  };
  function fail(code, httpStatus) { throw Object.assign(new Error(code), {driveCode: code, httpStatus}); }
  const dayKeys = ['date', 'dayType', 'dayTypeSource', 'calorieTargetKcal', 'mealStatus',
    'mealStatusSource', 'differenceKcal', 'calorieAssumptionKcal', 'calorieEstimateKcal', 'calculationBasis'];
  function scalar(value) {
    if (value === null || typeof value === 'string' || Number.isFinite(value)) return value;
    fail('failed');
  }
  function payload(source, includeNotes = false) {
    if (source?.format !== 'geunlog-analysis' || source.timezone !== 'Asia/Seoul' || source.days?.length !== 28) fail('failed');
    return {
      format: 'geunlog-drive-analysis', schemaVersion: 1, timezone: 'Asia/Seoul',
      period: {start: scalar(source.period.start), end: scalar(source.period.end)},
      days: source.days.map(day => ({
        ...Object.fromEntries(dayKeys.map(name => [name, scalar(day[name])])),
        actualIntakeKcal: null,
        bodyMeasurements: day.bodyMeasurements.filter(row => row.weight != null || row.waist != null)
          .map(row => ({
            time: scalar(row.time), weight: scalar(row.weight ?? null), waist: scalar(row.waist ?? null),
            ...(includeNotes && typeof row.note === 'string' && row.note.trim() ? {note: row.note} : {})
          })),
        workoutSets: day.workoutSets.map(row => ({name: scalar(row.name), weight: scalar(row.weight ?? null), repetitions: scalar(row.repetitions ?? null)}))
      }))
    };
  }
  async function digest(value) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
  }
  // Google-authenticated permission ID + exact existing file ID, not email,
  // path, or filename. The app-private binding UUID is verified by inspect().
  const ownerFileDigest = (accountId, fileId) =>
    digest(JSON.stringify(['geunlog-owner-file-v1', accountId, fileId]));
  const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  function strongValidator(value) {
    return typeof value === 'string' && /^"[\x21\x23-\x7e\x80-\xff]+"$/.test(value);
  }
  function api(transport) {
    const idPath = id => '/drive/v3/files/' + encodeURIComponent(id);
    async function request(path, options, token, signal) {
      const response = await transport('https://www.googleapis.com' + path, {
        ...options, signal, cache: 'no-store', credentials: 'omit', redirect: 'error',
        headers: {...options?.headers, Authorization: 'Bearer ' + token}
      }).catch(() => fail('retry'));
      if (response.ok) return {body: await response.json(), etag: response.headers.get('ETag')};
      if (response.status === 404) return null;
      if (response.status === 409) return {conflict: true};
      if (response.status === 412) fail('race', response.status);
      if (response.status === 401) fail('auth');
      if (response.status === 429 || response.status >= 500) fail('retry');
      if (response.status === 403) {
        const error = await response.json().catch(() => ({}));
        const reasons = error?.error?.errors || [];
        if (reasons.some(item => ['rateLimitExceeded', 'userRateLimitExceeded'].includes(item.reason))) fail('retry');
        if (reasons.some(item => item.reason === 'storageQuotaExceeded')) fail('failed');
        fail('remote');
      }
      fail('failed');
    }
    return {
      async account(token, signal) {
        const res = await request('/drive/v3/about?fields=user(permissionId,emailAddress)', {}, token, signal);
        const user = res?.body?.user;
        if (!user?.permissionId || !user.emailAddress) fail('auth');
        return {id: user.permissionId, label: user.emailAddress};
      },
      async reserve(token, signal) {
        const res = await request('/drive/v3/files/generateIds?count=1&space=drive', {}, token, signal);
        if (typeof res?.body?.ids?.[0] !== 'string') fail('failed');
        return res.body.ids[0];
      },
      async existingAnalysis(token, signal) {
        const query = new URLSearchParams({q: "trashed = false and name = '" + fileName + "'",
          spaces: 'drive', corpora: 'user', fields: 'files(id),nextPageToken,incompleteSearch', pageSize: '2'});
        const res = await request('/drive/v3/files?' + query, {}, token, signal);
        const listing = res?.body;
        if (!Array.isArray(listing?.files) || listing.incompleteSearch || listing.nextPageToken) fail('remote');
        return listing.files.map(file => file.id);
      },
      async read(id, token, signal, extraFields = '') {
        return request(idPath(id) + '?fields=' + encodeURIComponent(fields + extraFields), {}, token, signal);
      },
      async permissions(id, token, signal) {
        const query = new URLSearchParams({fields: 'nextPageToken,permissions(id,type,role,view,deleted)', includePermissionsForView: 'published'});
        const res = await request(idPath(id) + '/permissions?' + query, {}, token, signal);
        if (!Array.isArray(res?.body?.permissions) || res.body.nextPageToken) fail('remote');
        return res.body.permissions;
      },
      async create(binding, token, signal, name = fileName) {
        const res = await request('/drive/v3/files?ignoreDefaultVisibility=true&fields=id', {
          method: 'POST', headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({id: binding.fileId, name, mimeType: 'application/json',
            appProperties: {geunlogBinding: binding.id}})
        }, token, signal);
        if (!res || (!res.conflict && res.body?.id !== binding.fileId)) fail('remote');
      },
      async update(id, etag, body, token, signal) {
        if (!strongValidator(etag)) fail('remote');
        const res = await request('/upload' + idPath(id) + '?uploadType=media&fields=' + encodeURIComponent(fields), {
          method: 'PATCH', headers: {'Content-Type': 'application/json', 'If-Match': etag}, body
        }, token, signal);
        if (!res || res.conflict) fail('race');
        return res;
      },
      async validatorV2(id, token, signal) {
        const read = await request('/drive/v2/files/' + encodeURIComponent(id) + '?fields=id,etag,version', {}, token, signal)
          .catch(error => {
            if (['remote', 'failed'].includes(error.driveCode)) fail('pilot-v2-read');
            throw error;
          });
        if (read?.body?.id !== id) fail('pilot-validator-v2');
        return read.body;
      },
      async updateV2(id, etag, body, token, signal) {
        if (!strongValidator(etag)) fail('pilot-validator-v2');
        const res = await request('/upload/drive/v2/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id', {
          method: 'PUT', headers: {'Content-Type': 'application/json', 'If-Match': etag}, body
        }, token, signal);
        if (res?.body?.id !== id) fail('race');
      }
    };
  }

  function controller({storage, locks, drive, identity, verifyAccount, ownerPermit, ownerMode = Boolean(ownerPermit), existingOnly = false, verifyFile, enrollment, profile, snapshot, sourceStamp, online,
      render = () => {}, clock = Date.now, uuid = () => crypto.randomUUID()}) {
    let token, selected, operation, beforeMediaAttempt, timer, failures = 0, stopped = false, terminal = false, authorizing = false;
    const read = () => {
      const raw = storage.getItem(key);
      if (raw === null) return null;
      const b = JSON.parse(raw);
      if (b.version !== 1 || ![b.id, b.epoch, b.accountId, b.plan].every(x => typeof x === 'string' && x) ||
          typeof b.planList !== 'string' || (b.fileId != null && typeof b.fileId !== 'string')) fail('binding');
      return b;
    };
    const save = b => storage.setItem(key, JSON.stringify(b));
    const expandedScope = ownerMode && existingOnly;
    const sameBinding = (a, b) => Boolean(a && b && ['epoch','id','fileId','accountId','plan','planList'].every(k => a[k] === b[k]));
    const matchesPlan = (binding, target = profile(binding)) => target.name === binding.plan && target.list === binding.planList;
    const halted = b => storage.getItem(stopKey) === b.epoch;
    const invalid = b => storage.getItem(invalidKey) === b.id;
    const currentToken = () => token && token.expires > clock();
    const exclusive = action => {
      if (!locks?.request) fail('unsupported');
      return locks.request('geunlog-drive-sync-v1', action);
    };
    const notesLock = action => locks.request(notesKey, action);
    function noteState(binding) {
      const stored = binding?.fileId && JSON.parse(storage.getItem(notesKey + binding.fileId) || 'null');
      const sameTarget = stored && stored.id === binding.id && stored.accountId === binding.accountId;
      const sameConnection = sameTarget && stored.epoch === binding.epoch && stored.plan === binding.plan &&
        stored.planList === binding.planList && !halted(binding) && !invalid(binding);
      const enabled = Boolean(sameConnection && stored.enabled === true && typeof stored.revision === 'string' && stored.revision);
      const status = enabled ? (stored.status === 'sent' ? 'sent' : 'on') :
        sameTarget && (stored.enabled || stored.status === 'pending') ? 'pending' :
        sameConnection && stored.status === 'clean' ? 'clean' : 'off';
      return {enabled, status, revision: sameTarget ? stored.revision : null};
    }
    function saveNotes(binding, state) {
      storage.setItem(notesKey + binding.fileId, JSON.stringify({...state, id: binding.id,
        accountId: binding.accountId, epoch: binding.epoch, plan: binding.plan, planList: binding.planList}));
    }
    async function setNotes(enabled, expected) {
      if (!ownerMode || !expected || !locks?.request) return false;
      try {
        const changed = await notesLock(() => {
          const binding = read();
          if (!binding?.ready || binding.fileId !== expected.fileId || binding.epoch !== expected.epoch) return false;
          const current = noteState(binding);
          if (current.revision !== expected.revision || current.enabled === enabled) return false;
          if (enabled) {
            if (!currentToken() || authorizing || selected || terminal) fail('auth');
            guard(binding, token);
          }
          saveNotes(binding, {enabled, status: enabled ? 'on' : 'pending', revision: uuid()});
          return true;
        });
        if (changed) notesChanged();
        return changed;
      } catch (error) {
        view(error.driveCode || 'failed');
        return false;
      }
    }
    function notesChanged() {
      beforeMediaAttempt?.abort('notes-changed');
      refresh();
    }
    async function acknowledgeNotes(binding, intent, includesNotes) {
      if (!ownerMode) return;
      await notesLock(() => {
        const live = read();
        if (!sameBinding(live, binding) || halted(live) || invalid(live) || !matchesPlan(live)) return;
        const current = noteState(live);
        if (current.revision !== intent.revision || current.enabled !== intent.enabled) return;
        if (current.status === 'pending' && !includesNotes) {
          saveNotes(binding, {enabled: false, status: 'clean', revision: current.revision});
        } else if (current.enabled) {
          saveNotes(binding, {enabled: true, status: includesNotes ? 'sent' : 'on', revision: current.revision});
        }
      });
    }
    function view(code, binding = null) {
      try { binding ??= read(); } catch { /* Show a generic status for unreadable configuration. */ }
      let notes;
      try {
        if (ownerMode && binding?.ready && binding.fileId) {
          notes = {...noteState(binding), fileId: binding.fileId, epoch: binding.epoch,
            canEnable: Boolean(currentToken() && token.epoch === binding.epoch && !terminal &&
              !halted(binding) && !invalid(binding) && online())};
        }
      } catch { /* Malformed consent is never used to enable transmission. */ }
      const scopePending = Boolean(expandedScope && binding?.ready && !halted(binding) && !invalid(binding) && !notes?.enabled);
      const scopeConsent = scopePending && notes?.canEnable && !selected && !authorizing ?
        {fileId: binding.fileId, epoch: binding.epoch, revision: notes.revision} : null;
      render({code, message: codes[code], selected: selected && {account: selected.account, plan: selected.plan, transfer: Boolean(selected.transfer)}, notes, scopePending, scopeConsent, binding: binding && {
        plan: binding.plan, last: binding.last, readyFile: binding.ready && binding.fileId, stopped: halted(binding)
      }, account: token?.account?.label ?? null});
    }
    function guard(binding, session) {
      const live = read();
      if (stopped || session !== token || !live || (existingOnly ? !sameBinding(live, binding) :
          !sameBinding({...live, fileId: binding.fileId}, binding)) || halted(binding) || invalid(binding) ||
          session.epoch !== binding.epoch || session.account.id !== binding.accountId || !matchesPlan(binding) || (existingOnly &&
            (session.verifiedFileId !== binding.fileId || session.verifiedBindingId !== binding.id ||
             session.verifiedPlan !== binding.plan || session.verifiedPlanList !== binding.planList))) fail('binding');
      if (!currentToken()) fail('auth');
      if (!online()) fail('offline');
    }
    function invalidate() {
      // Write the stop marker independently of the in-flight binding write.
      clearTimeout(timer);
      stopped = true;
      token = selected = null;
      operation?.abort();
      const binding = read();
      if (binding) storage.setItem(stopKey, binding.epoch);
      view('off', binding);
    }
    async function authorize() {
      token = selected = null;
      stopped = terminal = false;
      clearTimeout(timer);
      operation?.abort();
      const attempt = new AbortController();
      operation = attempt;
      authorizing = true;
      try {
        if (!online()) fail('offline');
        if (!locks?.request) fail('unsupported');
        const original = read();
        const intent = profile(original);
        if (original && (invalid(original) || !matchesPlan(original, intent))) fail('binding');
        const access = await identity();
        if (attempt.signal.aborted) return;
        const account = await drive.account(access.value, attempt.signal);
        if (verifyAccount && !await verifyAccount(account)) fail('binding');
        const binding = read(), active = profile(binding);
        if (attempt.signal.aborted) return;
        if ((original ? !sameBinding(original, binding) : binding) ||
            active.name !== intent.name || active.list !== intent.list ||
            (binding && (invalid(binding) || binding.accountId !== account.id || !matchesPlan(binding, active)))) fail('binding');
        token = {...access, account};
        let transfer;
        if (existingOnly) {
          // Production cannot reserve or create files. A previously retained
          // incomplete binding requires recovery, not a new remote file.
          if (binding && (!binding.ready || !binding.fileId)) fail('remote');
          const checkTransfer = () => {
            const live = read(), active = profile(binding);
            if (attempt.signal.aborted || stopped || !currentToken() || token.value !== access.value ||
                (binding ? !sameBinding(live, binding) || invalid(live) : live) ||
                active.name !== intent.name || active.list !== intent.list) fail('binding');
            if (!online()) fail('offline');
          };
          let fileId = binding?.fileId;
          if (!binding) {
            const candidates = await drive.existingAnalysis(access.value, attempt.signal);
            checkTransfer();
            if (candidates.length !== 1 || typeof candidates[0] !== 'string' || !candidates[0]) fail('remote');
            fileId = candidates[0];
          }
          // Block a foreign account or same-name replacement before reading its file.
          if (!verifyFile || !await verifyFile(account, fileId)) fail('binding');
          checkTransfer();
          const remote = await inspect(binding || {fileId, accountId: account.id}, token, attempt.signal, checkTransfer);
          if (!remote || !isHash(remote.body.sha256Checksum)) fail('remote');
          checkTransfer();
          // The UUID is private to this Google OAuth application; retain its exact
          // value from discovery in every later inspection and conditional write.
          token.verifiedFileId = fileId;
          token.verifiedBindingId = remote.body.appProperties.geunlogBinding;
          token.verifiedPriorEpoch = binding?.epoch ?? null;
          token.verifiedPlan = intent.name;
          token.verifiedPlanList = intent.list;
          if (!binding) {
            transfer = {id: token.verifiedBindingId, fileId, ready: true,
              parent: remote.body.parents[0], remoteVersion: remote.body.version, checksum: remote.body.sha256Checksum,
              etag: remote.etag};
          }
        }
        if (ownerMode && binding && !halted(binding) &&
            (ownerPermit ? binding.ownerPermit === ownerPermit : enrollment && binding.enrollment === enrollment)) {
          token.epoch = binding.epoch;
          authorizing = false;
          view('ready', binding);
          schedule(0);
          return;
        }
        selected = {account: account.label, plan: intent.name, planList: intent.list, transfer,
          prior: binding, consentRaw: expandedScope ? storage.getItem(notesKey + (binding ?? transfer).fileId) : null};
        view('consent');
      } catch (error) {
        if (!attempt.signal.aborted) view(error.driveCode || 'auth');
      } finally {
        if (operation === attempt) authorizing = false;
      }
    }
    const hasRecords = analysis => analysis.days.some(day => day.workoutSets.length || day.bodyMeasurements.length);
    async function confirm() {
      if (!selected || !currentToken() || stopped) return view('auth');
      const intent = selected, session = token;
      try {
        await exclusive(async () => {
          const check = () => {
            const old = read(), active = profile(old);
            if (stopped || session !== token || intent !== selected || !currentToken() ||
                active.name !== intent.plan || active.list !== intent.planList ||
                (old && (invalid(old) || old.accountId !== session.account.id || !matchesPlan(old, active) || intent.transfer)) ||
                (intent.prior ? !sameBinding(old, intent.prior) : old)) fail('binding');
            if (existingOnly && ((old?.epoch ?? null) !== session.verifiedPriorEpoch ||
                (old ?? intent.transfer)?.fileId !== session.verifiedFileId ||
                (old ?? intent.transfer)?.id !== session.verifiedBindingId ||
                session.verifiedPlan !== active.name || session.verifiedPlanList !== active.list)) fail('binding');
            return {old, active};
          };
          check();
          if (intent.transfer) {
            const target = {plan: intent.plan, planList: intent.planList};
            const stamp = sourceStamp(target);
            if (!hasRecords(payload(await snapshot(target))) || stamp !== sourceStamp(target)) fail('empty');
          }
          const commit = () => {
            const {old, active} = check();
            const epoch = uuid();
            const next = {...old, ...intent.transfer, ...(ownerPermit ? {ownerPermit} : {}),
              ...(enrollment ? {enrollment} : {}), version: 1,
              id: old?.id ?? intent.transfer?.id ?? uuid(), epoch,
              accountId: session.account.id, plan: active.name, planList: active.list};
            if (expandedScope) {
              // Stage a consent for the new epoch, then commit the binding. Older tabs
              // cannot use the staged consent against their old epoch. No upload on failure.
              const k = notesKey + next.fileId;
              const previous = storage.getItem(k);
              if (previous !== intent.consentRaw) fail('binding');
              saveNotes(next, {enabled: true, status: 'on', revision: uuid()});
              const staged = storage.getItem(k);
              try { save(next); } catch (error) {
                if (storage.getItem(k) === staged) {
                  if (previous === null) storage.removeItem(k); else storage.setItem(k, previous);
                }
                throw error;
              }
            } else save(next);
            session.epoch = epoch;
            selected = null;
          };
          if (expandedScope) await notesLock(commit); else commit();
        });
        schedule(0);
      } catch (error) { view(error.driveCode || 'failed'); }
    }
    async function inspect(binding, session, signal, check = () => guard(binding, session)) {
      const remote = await drive.read(binding.fileId, session.value, signal, ',size');
      check();
      if (!remote) return null;
      const f = remote.body;
      if (existingOnly && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(f.appProperties?.geunlogBinding ?? '')) fail('remote');
      if (f.id !== binding.fileId || f.name !== fileName || f.mimeType !== 'application/json' ||
          f.ownedByMe !== true || f.shared !== false || f.trashed !== false || f.driveId ||
          f.capabilities?.canEdit !== true || f.owners?.[0]?.permissionId !== binding.accountId ||
          f.owners.length !== 1 || (binding.id ? f.appProperties?.geunlogBinding !== binding.id :
            !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(f.appProperties?.geunlogBinding ?? '')) ||
          f.parents?.length !== 1 || (binding.parent && f.parents[0] !== binding.parent) ||
          !/^\d+$/.test(f.version ?? '')) fail('remote');
      const acl = await drive.permissions(binding.fileId, session.value, signal);
      check();
      if (acl.length !== 1 || acl[0].role !== 'owner' || acl[0].type !== 'user' ||
          acl[0].id !== binding.accountId || acl[0].view || acl[0].deleted) fail('remote');
      if (ownerMode) {
        const validator = await drive.validatorV2(binding.fileId, session.value, signal);
        check();
        if (validator.version !== f.version) fail('race');
        if (!strongValidator(validator.etag)) fail('remote');
        return {...remote, etag: validator.etag};
      }
      if (!strongValidator(remote.etag)) fail('remote');
      return remote;
    }
    function acknowledge(binding, remote, contentHash) {
      binding.hash = contentHash;
      binding.checksum = remote.body.sha256Checksum;
      binding.etag = remote.etag;
      binding.remoteVersion = remote.body.version;
      binding.last = new Date(clock()).toISOString();
      delete binding.pending;
      save(binding);
    }
    async function sync() {
      clearTimeout(timer);
      const session = token;
      if (terminal || stopped || selected) return;
      try {
        await exclusive(async () => {
          if (terminal) return;
          const binding = read();
          if (!binding || stopped || halted(binding)) return view('off', binding);
          if (!currentToken() || session?.epoch !== binding.epoch) return view('auth', binding);
          guard(binding, session);
          if (existingOnly && (!binding.ready || !binding.fileId)) fail('remote');
          const attempt = new AbortController();
          operation = beforeMediaAttempt = attempt;
          const signal = attempt.signal;
          const limit = setTimeout(() => attempt.abort(), 15000);
          try {
            view('busy', binding);
            const checkUnclaimed = async () => {
              const matches = await drive.existingAnalysis(session.value, signal);
              guard(binding, session);
              if (matches.some(id => id !== binding.fileId)) fail('duplicate');
            };
            if (ownerMode && !binding.ready) await checkUnclaimed();
            if (!binding.fileId) {
              binding.fileId = await drive.reserve(session.value, signal);
              guard(binding, session);
              save(binding);
            }
            let remote = await inspect(binding, session, signal);
            if (!remote) {
              if (binding.ready) fail('remote');
              if (ownerMode) await checkUnclaimed();
              await drive.create(binding, session.value, signal);
              guard(binding, session);
              remote = await inspect(binding, session, signal);
              if (!remote) fail('remote');
            }
            if (!binding.ready) {
              if (ownerMode) await checkUnclaimed();
              // A newly created metadata-only file may not contain anyone's uploaded content.
              if ((remote.body.sha256Checksum && remote.body.sha256Checksum !== await digest('')) ||
                  (remote.body.size != null && String(remote.body.size) !== '0')) fail('race');
              guard(binding, session);
              Object.assign(binding, {ready: true, parent: remote.body.parents[0], etag: remote.etag,
                remoteVersion: remote.body.version, checksum: remote.body.sha256Checksum ?? null});
              save(binding);
            }
            if (binding.pending && remote.body.sha256Checksum === binding.pending.wireHash) {
              acknowledge(binding, remote, binding.pending.contentHash);
            }
            if (binding.etag !== remote.etag || binding.remoteVersion !== remote.body.version ||
                binding.checksum !== (remote.body.sha256Checksum ?? null)) fail('race');
            const stamp = sourceStamp(binding);
            const noteIntent = ownerMode ? noteState(binding) : {enabled: false, status: 'off'};
            const analysis = payload(await snapshot(binding), noteIntent.enabled);
            guard(binding, session);
            if (stamp !== sourceStamp(binding)) return schedule(0);
            if (!hasRecords(analysis)) return view('empty', binding);
            const body = JSON.stringify(analysis);
            const contentHash = await digest(body);
            guard(binding, session);
            if (stamp !== sourceStamp(binding)) return schedule(0);
            const includesNotes = noteIntent.enabled &&
              analysis.days.some(day => day.bodyMeasurements.some(row => Object.hasOwn(row, 'note')));
            if (binding.hash === contentHash && noteIntent.status !== 'pending') {
              if (includesNotes && noteIntent.status !== 'sent') await acknowledgeNotes(binding, noteIntent, true);
              return view('done', binding);
            }
            // Each wire body gets a unique marker so a lost response can be reconciled.
            const wire = JSON.stringify({...JSON.parse(body), exportedAt: new Date(clock()).toISOString(), transferId: uuid()});
            const wireHash = await digest(wire);
            guard(binding, session);
            if (stamp !== sourceStamp(binding)) return schedule(0);
            const startWrite = () => {
              guard(binding, session);
              if (signal.reason === 'notes-changed' || stamp !== sourceStamp(binding)) return null;
              if (ownerMode) {
                const latest = noteState(read());
                if (latest.revision !== noteIntent.revision || latest.enabled !== noteIntent.enabled) return null;
              }
              binding.pending = {wireHash, contentHash};
              save(binding);
              beforeMediaAttempt = null;
              // Return the request inside an object so the settings lock covers dispatch, not the network wait.
              return {request: ownerMode ? drive.updateV2(binding.fileId, remote.etag, wire, session.value, signal) :
                drive.update(binding.fileId, remote.etag, wire, session.value, signal)};
            };
            const upload = ownerMode ? await notesLock(startWrite) : startWrite();
            if (!upload) return schedule(0);
            let updated = await upload.request;
            if (ownerMode) {
              guard(binding, session);
              updated = await inspect(binding, session, signal);
              if (!updated || updated.etag === remote.etag || updated.body.version === remote.body.version) fail('remote');
            }
            guard(binding, session);
            if (updated.body.id !== binding.fileId || updated.body.sha256Checksum !== wireHash ||
                !strongValidator(updated.etag) || !updated.body.version) fail('remote');
            acknowledge(binding, updated, contentHash);
            await acknowledgeNotes(binding, noteIntent, includesNotes);
            failures = 0;
            view('done', binding);
            if (stamp !== sourceStamp(binding)) schedule(0);
          } catch (error) {
            if (signal.reason !== 'notes-changed') throw error;
            schedule(0);
          } finally {
            beforeMediaAttempt = null;
            clearTimeout(limit);
          }
        });
      } catch (error) {
        if (stopped || session !== token) return;
        const rawCode = error.driveCode || 'failed';
        const code = ['pilot-v2-read', 'pilot-validator-v2'].includes(rawCode) ? 'remote' : rawCode;
        if (code === 'auth') token = null;
        terminal = ['remote', 'race', 'binding', 'duplicate'].includes(code) ? code : false;
        view(code);
        if (code === 'retry' && failures++ < 4) schedule(Math.min(30000, 1000 * (2 ** failures)));
      }
    }
    function schedule(delay = 650) {
      if (stopped || terminal) return;
      clearTimeout(timer);
      timer = setTimeout(sync, delay);
    }
    function lifecycle(replaced = false) {
      try {
        const b = read();
        if (!b && !selected && !token && !operation) return;
        if (!replaced && b) {
          // Selection-only changes are not a change of the bound plan.
          // Revocation and invalidation markers are still authoritative.
          if (halted(b) || invalid(b)) return externalStop();
          return;
        }
        if (replaced && b) storage.setItem(invalidKey, b.id);
        invalidate();
      } catch { view('failed'); }
    }
    function disconnect() { try { invalidate(); } catch { view('failed'); } }
    function refresh() {
      if (authorizing || selected) return;
      try {
        const b = read();
        if (!b || halted(b) || invalid(b)) {
          if (b && (halted(b) || invalid(b))) {
            clearTimeout(timer);
            operation?.abort();
            token = selected = null;
          }
          return view(b && invalid(b) ? 'binding' : 'off', b);
        }
        if (terminal) return view(terminal, b);
        view(invalid(b) ? 'binding' : !online() ? 'offline' : !currentToken() ? 'auth' : 'ready', b);
        if (currentToken() && online()) schedule();
      } catch { view('failed'); }
    }
    function externalStop() {
      clearTimeout(timer);
      operation?.abort();
      token = selected = null;
      authorizing = false;
      refresh();
    }
    return {authorize, confirm, sync, schedule, lifecycle, disconnect, refresh, externalStop, approveScope: expected => setNotes(true, expected), notesChanged};
  }

  function googleIdentity(clientId) {
    return () => new Promise((resolve, reject) => {
      const factory = globalThis.google?.accounts?.oauth2?.initTokenClient;
      if (!factory) return reject(new Error('auth'));
      const client = factory({client_id: clientId, scope, include_granted_scopes: false,
        callback(response) {
          const scopes = (response.scope || '').trim().split(/\s+/);
          if (response.error || !response.access_token || scopes.length !== 1 || scopes[0] !== scope ||
              !Number.isFinite(Number(response.expires_in)) || Number(response.expires_in) <= 0) return reject(new Error('auth'));
          resolve({value: response.access_token, expires: Date.now() + Math.max(0, Number(response.expires_in) - 30) * 1000});
        },
        error_callback() { reject(new Error('auth')); }
      });
      client.requestAccessToken({prompt: 'select_account'});
    });
  }

  const pilotName = 'GeunLog_합성_운영검증.json';
  const pilotKey = 'geunlog-drive-pilot-file-v1';

  async function pilotTrial({drive, session, account, storage, locks, report}) {
    if (!locks?.request) fail('unsupported');
    const token = () => {
      if (session.expires <= Date.now()) fail('auth');
      return session.value;
    };
    return locks.request(pilotKey, async () => {
      let entry = JSON.parse(storage.getItem(pilotKey) ?? 'null');
      if (!entry) {
        entry = {id: crypto.randomUUID(), fileId: await drive.reserve(token())};
        storage.setItem(pilotKey, JSON.stringify(entry));
      }
      if (!/^[a-f0-9-]{36}$/.test(entry.id) || !/^[A-Za-z0-9_-]{10,}$/.test(entry.fileId)) fail('remote');
      let parent;
      const read = () => drive.read(entry.fileId, token(), undefined, ',size');
      const inspect = async remote => {
        const file = remote?.body;
        if (!file || file.id !== entry.fileId || file.name !== pilotName || file.mimeType !== 'application/json' ||
          file.ownedByMe !== true || file.shared !== false || file.trashed !== false || file.driveId ||
          file.capabilities?.canEdit !== true || file.owners?.length !== 1 || file.owners[0].permissionId !== account.id ||
          file.appProperties?.geunlogBinding !== entry.id || file.parents?.length !== 1 ||
          (parent && file.parents[0] !== parent) || !/^\d+$/.test(file.version ?? '')) fail('remote');
        const acl = await drive.permissions(entry.fileId, token());
        if (acl.length !== 1 || acl[0].type !== 'user' || acl[0].role !== 'owner' ||
          acl[0].id !== account.id || acl[0].view || acl[0].deleted) fail('remote');
        return remote;
      };
      let remote = await read();
      if (!remote) {
        if (entry.created) fail('remote');
        await drive.create(entry, token(), undefined, pilotName);
        remote = await read();
      }
      const before = await inspect(remote);
      parent = before.body.parents[0];
      storage.setItem(pilotKey, JSON.stringify({...entry, created: true}));
      const makeSample = version => JSON.stringify({format: 'geunlog-drive-pilot', synthetic: true, version});
      const first = makeSample(1), second = makeSample(2);
      const [emptyHash, firstHash, secondHash] = await Promise.all(['', first, second].map(digest));
      const originalHash = before.body.sha256Checksum;
      if (originalHash && ![emptyHash, firstHash, secondHash].includes(originalHash)) fail('race');
      if (!originalHash && before.body.size != null && String(before.body.size) !== '0') fail('race');
      const useV3 = strongValidator(before.etag);
      const versionSource = useV3 ? 'v3 응답 헤더' : 'v2 파일 메타데이터';
      const withValidator = async remoteFile => {
        if (useV3) {
          if (!strongValidator(remoteFile.etag)) fail('pilot-validator-v3');
          return remoteFile;
        }
        const validator = await drive.validatorV2(entry.fileId, token());
        // Never send a validator for a different revision than the checked metadata and ACL.
        if (validator.version !== remoteFile.body.version) fail('pilot-version-mismatch');
        if (!strongValidator(validator.etag)) fail('pilot-validator-v2');
        return {...remoteFile, etag: validator.etag};
      };
      const write = (etag, body) => useV3 ? drive.update(entry.fileId, etag, body, token()) :
        drive.updateV2(entry.fileId, etag, body, token());
      const firstState = await withValidator(before);
      report(versionSource + '에서 파일 버전을 확인했습니다. 조건부 갱신을 시험합니다.');
      const update = async (previous, body, hash) => {
        await write(previous.etag, body);
        const next = await withValidator(await inspect(await read()));
        if (next.body.sha256Checksum !== hash) fail('pilot-checksum');
        if (next.etag === previous.etag || next.body.version === previous.body.version) fail('pilot-validator-unchanged');
        return next;
      };
      const saved = originalHash === firstHash ? firstState : await update(firstState, first, firstHash);
      const latest = await update(saved, second, secondHash);
      try {
        await write(saved.etag, first);
      } catch (error) {
        if (error.httpStatus !== 412) throw error;
        const last = await withValidator(await inspect(await read()));
        if (last.etag !== latest.etag || last.body.version !== latest.body.version ||
          last.body.sha256Checksum !== secondHash) fail('race');
        return versionSource;
      }
      fail('stale-accepted');
    });
  }

  async function pilotAccess({location, history, document, fetch}) {
    const config = ownerConfig;
    const match = /^#drive-pilot=([a-f0-9]{48})$/.exec(location.hash);
    if (!match || location.origin !== config?.origin || location.pathname !== '/workout-app/') return null;
    history.replaceState(history.state, '', location.pathname + location.search);
    const invite = match[1];
    if (await digest(invite) !== config.inviteHash) return null;
    const drive = api(fetch);
    return {
      drive,
      prepare: () => new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.onload = resolve;
        script.onerror = () => {script.remove(); reject(new Error('auth'));};
        document.head.append(script);
      }),
      async authorize() {
        const session = await googleIdentity(config.clientId)();
        const account = await drive.account(session.value);
        if (await digest(invite + ':' + account.label.trim().toLowerCase()) !== config.accountHash) fail('binding');
        return {session, account};
      }
    };
  }
  function production() {
    if (globalThis.location?.origin !== ownerConfig.origin || location.pathname !== '/workout-app/' ||
        !isHash(ownerConfig.ownerFileHash)) return null;
    // Old private URLs are no longer an authentication input.
    if (/^#drive-sync=/.test(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
    let binding;
    try { binding = JSON.parse(localStorage.getItem(key)); } catch { return null; }
    const permit = binding?.ownerPermit;
    if (binding && !permit && binding.enrollment !== 'owner-v1') return null;
    if (permit && (typeof permit !== 'string' || !/^[a-f0-9]{48}$/.test(permit))) return null;
    return (async () => {
      if (permit && await digest(permit) !== ownerConfig.inviteHash) return null;
      let loader;
      return {drive: api(fetch.bind(globalThis)), identity: googleIdentity(ownerConfig.clientId),
        ownerPermit: permit, ownerMode: true, existingOnly: true,
        enrollment: permit ? undefined : 'owner-v1',
        verifyFile: async (account, fileId) =>
          await ownerFileDigest(account.id, fileId) === ownerConfig.ownerFileHash,
        prepare() {
          loader ||= new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://accounts.google.com/gsi/client';
            script.onload = resolve;
            script.onerror = () => {loader = null; script.remove(); reject(new Error('auth'));};
            document.head.append(script);
          });
          return loader;
        }};
    })();
  }
  return {payload, api, controller, googleIdentity, production, pilotAccess, pilotTrial, key, stopKey, invalidKey, notesKey, fileName};
})();
if (typeof module === 'object' && module.exports) module.exports = GeunLogDrive;
