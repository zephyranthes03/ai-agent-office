// The screens' words in Korean: the source every other language follows key by key (en.ts is typed
// as `Messages`, so a missing or extra key fails the typecheck). A word with values in it is a
// function of them; `code` spans in a page text are written between backticks.

/** RFC 5545 weekday codes, as a scheduler's rule names them. */
export type Weekday = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";
/** A word after a number, by the number's CLDR plural category (`other` for every count without its own form). */
export type Plural = { one?: string; other: string };

export const ko = {
  /** The language's own name, in the language menu. */
  languageName: "한국어",
  /** The BCP 47 tag dates, times and numbers are formatted with. */
  locale: "ko-KR",
  unknown: "미확인",

  /** The page's fixed words (index.html's `data-i18n` keys). */

  schedules: {
    title: "예약 수집", sources: "예약 원본", tasks: "예약 작업",
    empty: "아직 수집된 예약 원본이 없어요. 에이전트 앱의 예약 설정을 확인하고 다시 연결해 주세요.",
    noTasks: "등록된 예약 작업이 없어요.", active: (n: number) => "활성 " + n + "개",
    sourceState: { ok: "수집 중", empty: "예약 없음", absent: "원본 없음", unreadable: "읽기 실패 · 이전 정보일 수 있음", unsupported: "지원하지 않는 형식 · 확인 불가" },
    runStates: {"claimed": "실행 접수", "running": "스케줄러 실행 중", "completed": "완료 기록", "failed": "실패 기록", "unknown": "확인 불가", "cancelled": "취소", "missed": "누락 기록", "interrupted": "중단", "superseded": "다른 실행으로 대체", "delivery_failed": "전달 실패", "ok": "완료 기록", "error": "실패 기록", "skipped": "건너뜀", "fired": "실행 요청 접수", "late": "지연 접수", "checked": "조건 확인", "expired": "만료", "disabled": "비활성"} as Record<string, string>,
    definitionStates: { done: "예약 종료", completed: "예약 종료", error: "예약 오류" },
    noNativeScheduler: "내장 예약 수집 원본 없음 · 확장 예약은 별도 연결 필요", nextUnknown: "다음 실행 확인 불가", executionUnknown: "실제 실행 여부 확인 불가",
    running: "스케줄러 실행 표시", runningNote: "스케줄러가 기록한 표시예요. 현재 AI 작업 상태는 별도 신호가 필요해요.", sessionCreated: "예약 세션 생성",
    lastAttempt: "마지막 예약 처리", lastStatus: "기록된 실행 결과",
    management: { codex: "ChatGPT 앱 · Scheduled", "claude-code": "Claude 앱 · Scheduled", openclaw: "OpenClaw · Cron", hermes: "Hermes · Cron", opencode: "OpenCode · Schedule", pi: "pi" },
    manageNote: "예약 변경과 실행은 해당 도구에서 해 주세요.", definitionsOnly: "저장된 예약 정의예요. 앱·게이트웨이 가동 여부는 별도예요.",
    interval: (value: string) => `${value} 간격`,
  },

  page: {
    stripToggle: "미니 데스크", stripLabel: "미니 데스크 스트립", stripExpand: "작업실로 돌아가기", stripQuiet: "조용한 작업실",
    tagline: "함께 일하는 작업실", language: "화면 언어", summary: "세션 요약", needs: "나를 기다림", working: "작업 중", resting: "쉬는 중",
    waiting: "라운지", long: "오래 걸리는 턴", all: "전체", home: "퇴근", pairTitle: "이 기기를 연결해요",
    pairHelp: '컴퓨터에서 `agent-office pair`를 실행하거나 앱 메뉴의 "기기 연결…"을 누르면 8자리 코드가 나와요. 코드는 5분 동안 한 번만 쓸 수 있어요.', pairCode: "연결 코드",
    pairName: "이 기기 이름", pairNamePlaceholder: "예: 거실 태블릿", pairSubmit: "연결", office: "작업실", colleagues: "작업실 동료",
    launchNote: "이 화면을 볼 권한이 아직 없어요. 터미널에서 `agent-office ui`를 실행하고, 나온 주소로 1분 안에 열어 주세요.",
    launchRefused: " 이 링크는 이미 쓰였거나 1분이 지났어요. 직접 연 적이 없다면 다른 누군가 먼저 열었을 수 있으니 데몬을 다시 시작해 주세요(열린 화면의 권한이 모두 끝나요).",
    legendNeeds: "나를 기다림 !", legendError: "오류 ✕", legendReady: "완료 ✓", legendLong: "오래 걸림 ◷", legendUnknown: "신호 없음·예약 놓침 ?", sessionList: "세션 목록", listClose: "목록 닫기",
    listCloseLabel: "목록 패널 닫기", listCloseTitle: "패널을 닫고 작업실만 봐요 (보고 있는 탭을 한 번 더 눌러도 닫혀요)", listTabs: "세션 목록 보기",
    showInternal: "앱 내부 작업 보기", agent: "에이전트", leftWhen: "떠난 시각", oneHour: "1시간", twoHours: "2시간", today: "오늘",
    endedHow: "끝난 방식", everyKind: "전부", worthALook: "확인 필요만", search: "세션 찾기", searchPlaceholder: "이름, 코드, 도구로 찾기",
    identityNote: "색과 세 글자 코드는 같은 종의 동료를 구분하는 표시예요. 상태나 우선순위를 뜻하지 않아요.", detail: "세션 살펴보기", closeDetail: "정보 카드 닫기",
    openSession: "세션 열기", copy: "복사", sendHome: "목록에서 숨기기", nickname: "이름", nicknamePlaceholder: "비우면 프로젝트 이름", memo: "메모",
    memoPlaceholder: "한 줄 메모 (카드에서만 보여요)", character: "캐릭터", watch: "지켜보기 (★, 목록 위쪽)", alertOnRest: "쉬기 시작하면 알림", save: "저장",
    listOpen: "목록 열기", listHandle: "목록", footer: "기본적으로 세션 상태와 도구 이름 같은 메타데이터만 읽습니다. 직접 전달된 브리핑과 설정에서 켠 짧은 로컬 요약도 표시합니다. 권한 승인은 원래 도구에서 해 주세요.",
    // The settings dialog (index.html's #settings-dialog, settings-panel.ts).
    settingsOpen: "작업실 설정 열기", settingsButton: "설정", settingsKicker: "작업실 설정", settingsTitle: "설정",
    settingsLead: "저장하면 작업실 설정이 이 컴퓨터의 config.json에 기록되고 모든 화면에 반영돼요. 조명은 이 기기에만 적용돼요.", settingsClose: "설정 닫기", settingsAppearance: "보기와 동료",
    settingsNotifications: "알림", settingsOffice: "작업실의 하루", settingsLanguage: "작업실 언어",
    settingsLanguageHelp: "기기에서 상단 메뉴로 따로 고르지 않으면 모든 화면이 이 언어로 보여요.", settingsLanguageAuto: "기기 언어 따르기",
    settingsLighting: "작업실 조명", settingsLightingDay: "낮", settingsLightingSunset: "노을",
    settingsLightingNight: "포근한 밤", settingsLightingAuto: "자동",
    settingsLightingHelp: "이 기기에 바로 저장돼요. 자동은 현지 시각을 따르고, 기기가 다크 모드일 때는 포근한 밤으로 바뀌어요.",
    settingsCast: "캐릭터 정하는 방식", settingsCastHelp: "세션이 어떤 동물로 나타날지 정해요. 카드에서 직접 고른 캐릭터는 그대로 남아요.", settingsCastSession: "세션마다",
    settingsCastProject: "프로젝트마다", settingsCastAgent: "에이전트마다", settingsLabels: "이름표",
    settingsLabelsHelp: "가리키지 않아도 이름표가 보이는 동료예요.", settingsLabelsNeeds: "나를 기다리는 동료만", settingsLabelsEveryone: "모두",
    settingsLabelsHover: "가리킬 때만", settingsGlow: "나를 기다리는 동료에게 따뜻한 조명", settingsGlowHelp: "승인이나 답을 기다리는 동료 뒤로 은은한 빛이 들어요.",
    settingsSound: "알림 소리", settingsSoundHelp: "데스크톱 앱과 연결한 기기가 알림과 함께 내는 소리예요.", settingsSoundChime: "차임",
    settingsSoundAnimal: "동료의 울음소리", settingsSoundOff: "소리 없음", settingsBriefs: "로컬 응답 요약 보기",
    settingsBriefsHelp: "기본값은 꺼짐입니다. 켜면 이 컴퓨터에서 Claude Code와 Codex의 최근 응답 일부를 읽어 메모리에만 보관해요. 끄거나 화면을 공유하면 요약이 지워져요.",
    sessionDetails: "세션 정보 및 메모", settingsReady: "턴을 마치면 알림", settingsReadyHelp: "나를 기다릴 때뿐 아니라 세션이 턴을 마쳤을 때도 알려요.",
    settingsWander: "산책을 나서기까지", settingsWanderHelp: "쉬거나 기다리는 동료가 이만큼 지나면 자리에서 일어나 돌아다녀요. 0이면 바로 나서요.", settingsSeconds: "초",
    settingsAway: "퇴근하기까지", settingsAwayHelp: "쉬는 세션이 이만큼 지나면 다음 턴까지 작업실을 떠나 퇴근 탭으로 가요. 0이면 퇴근하지 않아요.", settingsMinutes: "분",
    settingsSave: "저장", settingsConnectors: "원격 커넥터",
  },

  /** The settings dialog's words that change with what happens (settings-panel.ts). */
  connectors: {
    loading: "커넥터를 불러오는 중…", loadFailed: "커넥터를 불러오지 못했어요. 설정을 다시 열어 주세요.",
    empty: "등록된 커넥터가 없어요. 데몬을 --mcp-port 옵션으로 실행한 뒤 터미널에서 추가하세요.",
    lastSeen: (time: string) => `마지막 활동 · ${time}`, never: "아직 활동 없음",
    revoke: "연결 해제", revoking: "연결 해제 중…", revoked: (name: string) => `${name} 연결을 해제했어요.`,
    revokeFailed: "연결을 해제하지 못했어요. 다시 시도해 주세요.", immediate: "연결 해제는 즉시 적용되며 취소할 수 없어요.",
  },
  settings: {
    cancel: "취소", close: "닫기", saving: "저장하는 중…", saved: "저장했어요. 열린 화면이 모두 따라가요.",
    invalidAway: "퇴근하기까지는 0에서 1440 사이의 정수(분)로 적어 주세요.", invalidWander: "산책을 나서기까지는 0에서 3600 사이의 정수(초)로 적어 주세요.",
    errors: {
      invalid_settings: "데몬이 이 값을 받지 않아 저장되지 않았어요.",
      config_unwritable: "config.json에 쓰지 못해 저장되지 않았어요. 파일이 심볼릭 링크가 아닌 일반 파일이고 쓸 수 있는지 확인해 주세요.",
      unauthorized: "화면 권한이 끝나 저장되지 않았어요. 새 링크로 다시 열어 주세요.",
      unsupported: "이 데몬은 화면에서 설정을 바꿀 수 없어요. 데몬을 업데이트하거나 config.json을 직접 고쳐 주세요.", network: "데몬에 닿지 못해 저장되지 않았어요.",
      no_access: "이 화면에서는 설정을 바꿀 수 없어요.", unconfirmed: "데몬의 답을 읽지 못해 저장됐는지 확인하지 못했어요. 다음 소식이 오면 화면이 그대로 따라가요.",
    } as Record<string, string>,
    failed: (status: number) => `저장하지 못했어요 (HTTP ${status}).`,
  },

  /** The page's words that change with what happens (app.ts). */
  app: {
    languageAuto: (name: string) => `기본값 (${name})`, hooksNotDelivered: "훅이 데몬에 닿지 않아요 · 터미널에서 agent-office doctor",
    launcherMissing: "훅 설정이 깨졌어요(Node 갱신?) · 터미널에서 agent-office install-hooks", notificationsBlocked: "알림이 시스템에서 막혀 있어요",
    openNotificationSettings: "알림 설정 열기", dismissNote: "닫기",
    connection: { connecting: "연결하는 중…", live: "실시간", retrying: "다시 연결하는 중…", "needs-launch": "권한 필요", "needs-pair": "연결 필요", failed: "연결 실패 · 새로 고쳐 주세요" },
    checkedAt: (time: string) => `· ${time} 확인`, desks: (count: number) => `업무 자리 ${count}`,
    roomPendingShrink: "빈 자리를 잠시 그대로 두었다가 정리해요.", roomTransitioning: "책상과 쉼터가 자리를 잡고 있어요.", roomSettled: "하나로 이어진 작업실",
    lastSignal: (ago: string) => `마지막 신호 ${ago}`, clickForDetail: "클릭하면 자세히 볼 수 있어요", hintTouch: "동료를 눌러 살펴보세요",
    hintPointer: "동료에게 마우스를 올려 보세요", motionReduced: "동작 줄이기 적용 중", motionShow: "▷ 움직임 보기", motionPause: "Ⅱ 움직임 쉬기",
    daemonUnreachable: "데몬에 닿지 못했어요.", showList: "목록 보기", expand: "크게 보기", waitingOff: "라운지 접기", waitingOn: "라운지 펼치기",
    lightingLabel: (current: string, next: string) => `작업실 조명 · ${current}. 다음 조명은 ${next}`,
    openDesk: "공용석", team: "팀",
    pairRefused: "코드가 맞지 않거나 시간이 지났어요. 컴퓨터에서 새 코드를 받아 주세요.", pairFailed: "연결하지 못했어요. 잠시 뒤 다시 해 주세요.",
    /** The name a paired device gets when none is typed. */
    defaultDeviceName: "기기", copied: "복사했어요", copyFailed: "복사하지 못했어요 · 직접 선택해 주세요", artLoading: "작업실 그림을 준비하고 있어요…",
    artFailed: (reason: string) => `그림을 불러오지 못해 단순한 모양으로 보여 줘요. (${reason})`,
    artFileFailed: (url: string) => `그림 자료를 읽지 못했어요: ${url}`,
  },

  /** States, signals, times and a session's facts (format.ts, model.ts). */
  format: {
    states: { idle: "쉬는 중", working: "작업 중", waiting_dependency: "하위 작업을 기다림", waiting_user: "나를 기다림", error: "실패", done: "마침", unknown: "신호 없음", paused: "일시 정지", cancelled: "취소됨" },
    signals: { approval: "승인 대기", input: "입력 대기", error: "턴 실패", lost: "작업 중 종료", schedule_missed: "예약 놓침" },
    origins: { human: "직접 입력", scheduled: "예약 실행", automation: "자동화", sdk: "SDK", external: "외부" } as Record<string, string>,
    delegationTargets: { cloud: "클라우드 세션", local: "이 컴퓨터의 세션" } as Record<string, string>, otherSession: "다른 세션",
    delegationInitiations: { user_asked: "사용자 요청", own_initiative: "자체 판단" } as Record<string, string>,
    species: { otter: "수달", cat: "고양이", bird: "새", dog: "강아지", rabbit: "토끼", fox: "여우", panda: "판다", hedgehog: "친칠라" },
    launchers: { "duet-app": "Claude Duet 앱", "muse-app": "Muse 앱", "claude-app": "Claude 앱", "codex-app": "Codex 앱", vscode: "VS Code", terminal: "터미널" } as Record<string, string>,
    helper: (kind: string) => `${kind} 보조`, today: "오늘", tomorrow: "내일", yesterday: "어제",
    monthDay: (month: string, day: string) => `${month}.${day}`,
    weekdays: { MO: "월", TU: "화", WE: "수", TH: "목", FR: "금", SA: "토", SU: "일" } as Record<Weekday, string>, once: "한 번",
    everyMinutes: (n: number) => `${n}분마다`, everyHours: (n: number) => `${n}시간마다`,
    /** Every 24 hours from no set hour; at a minute past each hour when one is named. */
    daily24h: (minute: number) => "매일" + (minute > 0 ? ` 매시 ${minute}분` : ""),
    daily: (n: number) => (n === 1 ? "매일" : `${n}일마다`),
    /** A weekly rule: on weekdays, on the days named (already in words), or with no day named. */
    weekly: (n: number, days: "weekdays" | readonly string[]) => {
      const named = days === "weekdays" ? "평일" : days.length > 0 ? `매주 ${days.join("·")}` : "매주";
      return n === 1 ? named : `${n}주마다 ${named}`;
    },
    /** A rule in words with the time of day it names, if any. */
    atTime: (rule: string, time: string | null) => (time === null ? rule : `${rule} ${time}`), seconds: (s: number) => `${s}초`,
    minutes: (m: number) => `${m}분`, hours: (h: number, m: number) => (m === 0 ? `${h}시간` : `${h}시간 ${m}분`),
    days: (d: number, h: number) => (h === 0 ? `${d}일` : `${d}일 ${h}시간`), justNow: "방금",
    ago: (duration: string) => `${duration} 전`,
    ends: { completed: "정상 완료", interrupted: "Esc로 중단", cancelled: "취소됨", failed: "실패" } as Record<string, string>,
    internal: "앱 내부 작업", scheduledUnsure: "예약 · 실행 확인 못 함", scheduledNextUnknown: "예약 · 다음 실행 미확인",
    scheduledArrives: (time: string) => `예약 · ${time} 출근 예정`, benchedNextUnknown: "예약 대기 · 다음 실행 미확인",
    benchedNext: (time: string) => `예약 대기 · 다음 ${time}`, sentHome: "목록에서 숨김", ended: "끝남", longTurn: "오래 걸리는 턴",
    awayReady: "퇴근함 · 턴 마침", awayOpened: "퇴근함 · 열리기만 함", away: "퇴근함", resting: "쉬는 중",
    delegationWait: (target: string, count: number) => `${target} ${count}건 돌아오길 기다림`,
    subprocesses: (count: number) => `서브 프로세스 실행 중 · ${count}개`, restingReady: "쉬는 중 · 턴 마침", openedOnly: "열리기만 함 · 출근 대기",
    nextRun: "다음 실행", waitingApproval: "승인 기다림", waitingAnswer: "답변 기다림", inOriginalTool: "내용은 원래 도구에서", currentTool: "지금 도구",
    answeringWithoutTool: "도구 없이 응답 중", none: "없음", delegated: "위임", delegatedCount: (count: number) => `위임 ${count}`,
    taskStatus: { active: "활성", paused: "일시정지" } as Record<string, string>,
    runStatus: { completed: "완료", succeeded: "완료", failed: "실패", running: "실행 중", cancelled: "취소됨" } as Record<string, string>,
    unsureReasons: { execution_unconfirmed: "실행 중인지 확인할 근거가 부족해요", daemon_down: "그 시각에 데몬이 꺼져 있었어요", source_down: "그 시각에 예약 기록을 읽지 못했어요" } as Record<string, string>,
    agent: "에이전트", project: "프로젝트", task: "예약", taskThreadNote: "이 대화가 예약의 스레드예요 · 실행은 여기에 턴으로 붙어요",
    missedNote: "예정 시각이 지났는데 실행 기록이 없어요", unsureRun: "확인 못 한 회차", nextRunNote: "예약 앱이 정한 시각 · 몇 분 늦게 시작할 수 있어요", repeats: "반복",
    runLinked: "세션으로 연결됨", runUnlinked: "세션 미연결", threadRan: "예약의 스레드에서 실행", threadUnlinked: "예약의 스레드 미연결", lastRun: "마지막 실행",
    noneYet: "아직 없음", taskState: "예약 상태", managedIn: "관리", chatgptScheduled: "ChatGPT 앱 · Scheduled", lastChecked: "마지막 확인",
    taskId: "예약 ID", sinceSignal: "이 신호가 시작된 뒤", thisTurn: "이번 턴", includingWait: (duration: string) => `나를 기다린 ${duration} 포함`,
    sinceTurnStart: "턴 시작부터", atLeast: (duration: string) => `최소 ${duration}`, sinceFirstSeen: "처음 관측한 뒤 · 시작 미확인",
    finishedTurn: "마친 턴", tookUnknown: (unknown: string) => `소요 ${unknown}`, finishedAgo: (ago: string) => `${ago} 마침`,
    startNotReceived: "시작 시각을 받지 않아요", lastSignal: "마지막 신호", processAlive: "프로세스 생존", notSentToScreen: "화면에 전달되지 않아요",
    startedBy: "시작 경로", parentSession: "상위 세션", sessionId: "세션 ID", delegatedWork: "위임한 일",
    delegationCounts: (open: number, returned: number) => `${open}건 진행 중 · ${returned}건 돌아옴`,
    delegatedWorkNote: "다른 세션에 맡긴 일 · 결과는 작업 알림으로 돌아와요", delegationN: (n: number) => `위임 ${n}`,
    delegationSince: (started: string, running: string, stale: boolean) => `${started} 시작 · ${running}째${stale ? " · 돌아오지 않음" : ""}`,
  },

  /** The pinned card (card.ts) and the name a screen reader announces (widgets.ts). */
  briefs: {
    title: "브리핑", explicit: "받은 브리핑", transcript: "로컬 응답 요약", previous: "이전 브리핑", next: "다음 브리핑", more: "더 보기",
    queued: (label: string) => "선택 회신함: " + label, replyOnComputer: "컴퓨터에서 선택할 수 있어요", replyFailed: "회신 여부를 확인하지 못했어요.",
    dismiss: "확인(×)", clear: "모두 비우기", dismissFailed: "브리핑을 지우지 못했어요. 다시 시도해 주세요.",
    open: "원본 브리핑 열기 ↗", opened: "원본 브리핑을 열었어요.", openFailed: "원본 브리핑을 열지 못했어요.",
    openExternal: (host: string) => `원본 열기 (${host}) ↗`, openedSession: "링크 대신 세션을 열었어요.",
    warning: "외부 사이트를 브라우저에서 열까요? 이메일·외부 메시지에서 추출된 링크일 수 있으니 주소를 확인하세요.",
    trust: "이 도메인 신뢰하고 열기", once: "이번만 열기", trustFailed: "신뢰 도메인을 저장하지 못해 링크를 열지 않았어요.",
    dispatch: "작업 전달 준비", draft: "프롬프트 초안", copy: "프롬프트 복사", start: "프롬프트 복사 & 로컬 세션 열기",
    review: "내용을 확인하고 직접 붙여넣어 주세요. 자동으로 실행되지 않아요.", copied: "프롬프트를 복사했어요.", starting: "복사했어요. 로컬 세션을 여는 중이에요.",
    started: "복사하고 빈 로컬 세션을 열었어요. 확인 후 직접 붙여넣어 주세요.", startFailed: "복사했지만 로컬 세션이 열렸는지 확인할 수 없어요.",
  },

  card: {
    opened: {
      tmux: "tmux의 그 창으로 갔어요.", iterm: "iTerm2의 그 탭으로 갔어요.", terminal_tab: "Terminal의 그 탭으로 갔어요.",
      editor_window: "편집기의 그 창으로 갔어요.", app: "앱을 앞으로 가져왔어요. 그 창은 직접 골라 주세요.", link: "앱에서 그 대화를 열었어요.",
      resume: "새 터미널 창에서 다시 열었어요.",
    } as Record<string, string>,
    openedOther: "열었어요.", openSsh: "다른 컴퓨터에서 접속한 세션이라 여기서는 열 수 없어요.", openUnsupported: "이 OS에서는 아직 바로 갈 수 없어요.",
    windowNotFound: "그 창을 찾지 못했어요.", reopenFailed: "다시 열지 못했어요.", sendHomeNote: "작업은 계속되며, 새 활동이 감지되면 다시 표시됩니다.",
    sendHomeWaitingNote: "답을 정말 기다리는 중이면 원래 도구에서 확인해 주세요. Esc로 거절한 요청이 남은 거라면 목록에서 숨겨도 돼요.",
    identity: (code: string) => `식별 ${code}`, watched: "지켜보는 중", taskGone: "이 예약은 이제 라운지에 없어요. 마지막으로 받은 정보를 보여 줘요.",
    sessionGone: "이 세션은 끝났거나 목록에서 빠졌어요. 마지막으로 받은 정보를 보여 줘요.",
    taskNote: "예약의 변경과 실행은 ChatGPT 앱의 Scheduled에서 해 주세요. 이 화면은 알려 주기만 해요.",
    sessionNote: "승인과 답변은 원래 도구에서 해 주세요. 이 화면은 알려 주기만 해요.", automaticSpecies: (species: string) => `자동 (${species})`,
    saving: "저장하는 중…", saved: "저장했어요.", noLongerKnown: "이 세션은 이제 데몬에 없어요.",
    saveFailed: (status: number) => `저장하지 못했어요 (HTTP ${status}).`, busyCannotSendHome: "지금은 작업 중이라 목록에서 숨길 수 없어요.",
    sendHomeFailed: (status: number) => `목록에서 숨기지 못했어요 (HTTP ${status}).`, computer: "컴퓨터",
    continueThere: (machine: string, active: boolean) => `${machine}에서 ${active ? "이 세션으로 가 주세요" : "이 세션을 다시 열 수 있어요"}. 승인과 답은 그곳에서 해요.`,
    alreadyOpening: "이미 여는 중이에요.", accessEnded: "화면 권한이 끝났어요. 새 링크로 다시 열어 주세요.",
    openFailed: (status: number) => `열지 못했어요 (HTTP ${status}).`,
  },

  /** Starting, stopping and restarting an agent's process (process-controls.ts). */
  controls: {
    stop: "종료", restart: "재시작", confirmStop: "종료 확인", confirmRestart: "재시작 확인", cancel: "취소",
    note: "에이전트 프로세스를 끝내요. 대화는 남아서 다시 열 수 있어요. 작업 중에는 할 수 없어요.", askStop: "이 세션의 에이전트를 끝낼까요? 터미널의 그 창에서 에이전트가 종료돼요.",
    askRestart: "에이전트를 끝내고 같은 대화를 새 터미널 창에서 다시 열까요?",
    pending: { stop: "종료를 요청하는 중…", restart: "재시작을 요청하는 중…", start: "시작을 요청하는 중…" } as Record<string, string>,
    steps: { stopping: "에이전트를 끝내는 중…", stopped: "끝났어요. 새 창을 여는 중…", starting: "새 창에서 같은 대화를 여는 중…", launching: "새 창에서 시작하는 중…", running_command: "서비스 명령을 실행하는 중…", confirming: "결과를 확인하는 중…" } as Record<string, string>,
    done: { stop: "종료했어요.", restart: "같은 대화로 다시 시작했어요.", start: "새 세션을 시작했어요." } as Record<string, string>,
    leftover: (count: number) => ` 함께 끝나지 않은 하위 프로세스 ${count}개가 남아 있어요.`,
    service: {
      state: { running: "서비스 실행 중", stopped: "서비스 꺼짐", unknown: "서비스 상태를 읽지 못했어요" } as Record<string, string>,
      action: { start: "시작", stop: "멈추기", restart: "재시작" } as Record<string, string>,
      ask: { start: "이 서비스를 시작할까요?", stop: "이 서비스를 멈출까요? 연결된 작업이 함께 끊겨요.", restart: "이 서비스를 다시 시작할까요? 잠시 끊겨요." } as Record<string, string>,
      askAllThreads: " 이 데몬의 모든 스레드가 함께 멈춰요.", confirm: "확인",
      done: { start: "시작했어요.", stop: "멈췄어요.", restart: "다시 시작했어요." } as Record<string, string>,
    },
    chip: { stop: "종료 중", restart: "재시작 중", start: "시작 중" } as Record<string, string>,
    reasons: {
      at_work: "작업 중이라 할 수 없어요. 턴이 끝난 뒤 다시 해 주세요.", busy: "이미 요청이 진행 중이에요.", has_children: "도우미 세션이 아직 일하고 있어요.",
      not_active: "이 세션은 지금 실행 중이 아니에요.", host_not_terminal: "앱이나 편집기 안의 세션은 그 앱에서 다뤄 주세요.",
      app_owned: "앱이나 확장 프로그램이 띄운 프로세스라 그 앱에서 다뤄 주세요.", service_not_installed: "이 서비스의 명령을 찾지 못했어요.",
      status_shape_unknown: "서비스 상태를 읽을 수 없어 제어를 껐어요.", status_unreadable: "서비스 상태를 읽지 못했어요.",
      run_in_progress: "예약 작업이 실행 중이라 멈출 수 없어요.", run_due_soon: "10분 안에 예약 작업이 돌아서 지금은 멈출 수 없어요.",
      command_failed: "서비스 명령이 실패했어요.", command_timeout: "서비스 명령이 시간 안에 끝나지 않았어요.",
      not_confirmed: "명령은 끝났지만 서비스가 실행되는 것을 확인하지 못했어요.", no_tty: "터미널에 연결되지 않은 프로세스라 건드리지 않았어요.",
      ssh: "다른 컴퓨터에서 접속한 세션이라 여기서는 할 수 없어요.", instance_changed: "그 사이 프로세스가 바뀌었어요. 카드를 다시 확인해 주세요.",
      identity_unverified: "이 세션의 프로세스를 정확히 확인하지 못해 건드리지 않았어요.", inventory_mismatch: "에이전트가 알려 준 세션 목록과 맞지 않아 건드리지 않았어요.",
      inventory_unavailable: "에이전트의 세션 목록을 읽지 못해 건드리지 않았어요.", signal_not_permitted: "이 프로세스를 끝낼 권한이 없어요.",
      still_running: "에이전트가 끝나지 않았어요. 세션을 열어 직접 확인해 주세요.", terminal_not_opened: "새 터미널 창을 열지 못했어요.",
      no_process: "새 창에서 에이전트가 실행되지 않았어요. 그 창을 확인해 주세요.", no_first_signal: "새 창의 에이전트에게서 아직 신호가 없어요. 그 창을 확인해 주세요.",
      hooks_missing: "이 에이전트의 hook이 도착한 적이 없어 시작을 확인할 수 없어요.", folder_missing: "그 폴더가 없어요.",
      not_declared: "이 에이전트는 이 제어를 지원하지 않아요.", unsupported_platform: "이 OS에서는 아직 할 수 없어요.",
      daemon_restarted: "데몬이 다시 시작해 이 요청을 이어가지 않았어요. 결과를 확인한 뒤 다시 해 주세요.",
    } as Record<string, string>,
    failed: (reason: string) => `할 수 없었어요 (${reason}).`, requestFailed: (status: number) => `요청하지 못했어요 (HTTP ${status}).`,
    newSession: "새 세션", startTitle: "새 세션 시작", startAgent: "에이전트", startFolder: "폴더", startOther: "다른 폴더…", startPath: "절대 경로",
    startSubmit: "새 터미널 창에서 시작", startNote: "프롬프트 없이 에이전트만 열어요. 첫 신호가 오면 작업실 앞쪽에 나타나요.",
  },

  /** The list beside the office (list-panel.ts). */
  list: {
    scheduled: "예약", noMatch: "찾는 세션이 없어요.",
    empty: { needs: "지금 나를 기다리는 세션은 없어요.", working: "지금 작업 중인 세션은 없어요.", resting: "쉬는 세션은 없어요.", waiting: "라운지에 있는 세션은 없어요.", home: "퇴근한 세션은 없어요.", all: "아직 세션이 없어요." },
  },

  /** The office board's periods (board.ts). */
  board: {
    month: (index: number) => `${index + 1}월`, monthTitle: (year: number, index: number) => `${year}년 ${index + 1}월`,
    quarterTitle: (year: number, quarter: number) => `${year}년 ${quarter}분기`, monthly: "월간", quarterly: "분기",
    notStarted: "아직 시작하지 않은 기간", noRecords: "이 기간의 관측 기록 없음",
    quarterCoverage: (months: number, future: boolean) => `${months}개월의 관측 기록${future ? " · 미래 월은 미집계" : ""}`,
    monthCoverage: (index: number, lastDay: number, missing: number) => `${index + 1}월 1–${lastDay}일 · ${missing > 0 ? `기록 공백 ${missing}일` : "관측 기록 기준"}`,
  },

  /** The board and the rewards on the walls and their dialogs (wall.ts). */
  wall: {
    inbox: "VIP 우편함", drawers: "보관 서랍", clock: "벽시계", flow: "이달의 흐름",
    channels: "MCP 채널", hooks: "훅 전달 상태", healthy: "전달 경고 없음",
    servers: "훅에서 확인된 서버", services: "백그라운드 서비스", idle: (n: number) => "+" + n + "개 관찰 중 · 대기",
    noChannels: "아직 활동 없음", noServers: "아직 MCP 도구 사용이 관측되지 않았어요.", noServices: "보고된 서비스가 없어요.",
    noConnectors: "등록된 커넥터가 없어요.", activeSessions: (n: number) => "활성 세션 " + n + "개",
    failures: (n: number) => "실패 " + n + "회", lastFailure: "마지막 실패",
    quota: "한도", tokens: "토큰",
    presets: { combined: "우리 작업실", goal: "이달의 목표", rhythm: "작업의 리듬", health: "오늘의 점검" },
    awards: ["새해의 첫걸음", "함께한 온기", "작은 새싹", "봄의 한 페이지", "초록빛 하루", "쌓여가는 햇살", "여름의 결실", "한낮의 여유", "가을의 첫 수확", "우리의 작은 숲", "따뜻한 마무리", "한 해의 별"],
    issues: { error: "턴이 실패했어요", lost: "작업 중 연결이 사라졌어요" }, note: "완료 신호로 쌓은 기록이에요. 작업의 품질이나 프로젝트 완성도를 뜻하지 않아요.",
    chartLabel: (title: string, cumulative: boolean, coverage: string, total: string) => `${title} ${cumulative ? "누적 턴 완료" : "기간별 턴 완료"}. ${coverage}. 합계 ${total}회.`,
    goalProgress: (period: string) => `${period} 목표 진척`, turnsOf: (total: string, target: string) => `${total} / ${target} 턴 완료`,
    quarterStamps: "분기 진척 도장", monthStamps: "이달의 진척 도장",
    stamp: (threshold: number, earned: boolean) => `${threshold}% ${earned ? "달성" : "아직"}`,
    cancelled: (count: string) => `중단된 턴 ${count}회 · 목표와 도장에는 넣지 않아요`, rewardFuture: "아직 오지 않은 달", rewardNoRecords: "관측 기록 없음",
    rewardNoGoal: "목표 없이 기록 중", rewardEarnedCurrent: "목표 달성 · 월말 확정", rewardEarned: "월간 목표 달성", rewardCollecting: "차곡차곡 모으는 중",
    rewardKept: "그대로 남겨 둔 기록", plaques: "월별 기념패", seasons: "함께 만든 계절", close: "닫기", month: "월간", quarter: "분기",
    previousPeriod: "이전 기간", nextPeriod: "다음 기간", recordPeriod: "기록 기간", byMonth: "월별", byQuarter: "분기별",
    archiveTitle: "우리 작업실의 기념장", archiveLead: "목표를 채운 달도, 조금 모자랐던 달도.", archiveGrouping: "기념장 묶음", kickerMonth: "기억하고 싶은 순간",
    kickerArchive: "우리가 간직한 작은 것들", kickerHealth: "한눈에 보는 오늘", kickerQuarter: "함께한 세 달",
    kickerJournal: (index: number) => `${index + 1}월의 일지`, healthPeriod: (month: string, day: string) => `${month}.${day} · 오늘`,
    boardPeriod: (year: number, index: number) => `${year} · ${index + 1}월`,
    sessionsToCheck: { one: "개 세션, 지금 확인해 주세요", other: "개 세션, 지금 확인해 주세요" } as Plural, sessions: (count: number) => `${count}개 세션`,
    issuesToday: "오늘 이상 감지", approvalWaits: "승인·입력 대기", nothingToday: "오늘의 관측 기록이 없어요.", drawnLater: "기록이 쌓이면 여기에 그려 드릴게요.",
    monthRecord: "이달의 기록", times: { one: "회", other: "회" } as Plural, soloTurns: "혼자 끝낸 턴", stoppedTurns: "멈춘 턴 ", longWaits: "5분 넘긴 대기 ",
    endedTurns: "끝난 턴 ", count: (n: number) => `${n}건`,
    careSummary: (title: string, solo: string, total: string) => `${title} 혼자 끝낸 턴 ${solo}, 턴 완료 ${total}회`,
    careNote: "혼자 끝낸 턴은 끝난 턴 중 한 번도 나를 기다리지 않은 턴, 멈춘 턴은 끝난 턴 중 취소·실패·작업 중 연결 소실, 5분 넘긴 대기는 승인·입력 대기 중 답하기까지 5분을 넘긴 것이에요. 하위 작업은 넣지 않아요.",
    completedToday: "오늘 턴 완료 ", issuesNow: "현재 이상 ",
    boardLabel: (heading: string, summary: string) => `${heading}. ${summary}. 자세히 보기`,
    healthSummary: (count: number) => `지금 확인할 세션 ${count}개`,
    turnsSummary: (title: string, total: string) => `${title} 턴 완료 ${total}회`, viewRecord: (label: string) => `${label}. 기록 보기`,
    inProgress: " · 진행 중", record: " · 기록", needsLook: "확인 필요", resolved: "지금은 해소", healthTitle: "오늘의 작업실 점검",
    sessionsUnit: { one: "개 세션", other: "개 세션" } as Plural, issuesLabel: "지금 확인할 이상 신호 · 승인·입력 대기 제외",
    sessionsShort: { one: "세션", other: "세션" } as Plural, notZero: "0건으로 표시하지 않습니다.",
    healthNote: "실패와 작업 중 연결 소실을 세션별로 한 번씩 셉니다. 승인·입력 대기와 조용한 긴 작업은 넣지 않아요.", rhythm: "작업 리듬", progressTitle: "작은 진전",
    runningTotal: "누적 진척", byMonthTurns: "월별 턴 완료", byDayTurns: "일별 턴 완료", observedTurns: "관측된 턴 완료", quarterGoal: "세 달의 합산 목표",
    monthGoal: "월간 목표", progress: "진척", goalLine: "┄ 목표선", day: (n: number) => `${n}일`,
    quarterNote: "분기 도장은 세 달의 합산 진척이고, 기념패는 달마다 남아요.", gapsNote: "빈 구간은 관측하지 못한 날이에요.",
    setGoalNote: " 목표는 config.json의 scene.board.monthly_target에서 정할 수 있어요.",
    monthRecordTitle: (year: number, label: string) => `${year}년 ${label}의 기록`,
    storyEarnedCurrent: "이번 달 목표를 채웠어요. 월말까지 기록은 계속 쌓여요.", storyEarned: "이달의 목표를 채우며 남긴 작은 기념패예요.",
    storyPartial: "목표에 닿지 않아도, 함께한 기록은 남아요.", storyFuture: "미래의 기록은 미리 채우지 않아요.", storyNoGoal: "목표 없이 쌓은 기록이에요.",
    storyOther: "기록이 있는 만큼, 천천히 쌓아 가요.", ruleCurrent: "이번 달의 도장과 기념패는 목표를 바꾸면 다시 계산돼요.",
    ruleFinal: "지난 달의 목표와 기념패는 지금 목표를 바꿔도 그대로예요.", ruleFuture: "아직 오지 않은 기간이에요.", thatMonthGoal: "그달의 목표", reached: "달성률",
    turns: (amount: string) => `${amount} 턴`, quarterHeading: (quarter: number) => `${quarter}분기 `,
    quarterMonths: (first: number, last: number) => `${first + 1}월 — ${last + 1}월`,
    archiveNote: "기념패는 달마다 그달의 목표를 채웠을 때 남아요. 분기별 보기에서도 각 달의 기록을 그대로 보여 줘요.", archiveNoGoal: " 지금은 목표 없이 기록만 쌓고 있어요.",
  },

  /** The desktop app's notifications, tray menu and dialogs (packages/app). */
  desktop: {
    strip: "미니 데스크 스트립",
    finishedTurn: "마친 턴", durationUnknown: "걸린 시간 미확인", took: (duration: string) => `${duration} 걸림`,
    trayNeedsYou: (count: number) => `AI Agent Office · 나를 기다림 ${count}`, open: "AI Agent Office 열기",
    showNeedsYou: (count: number) => `나를 기다림 보기 (${count})`, unmute: "알림 다시 켜기",
    unmuteUntil: (time: string) => `알림 다시 켜기 (${time}까지 꺼짐)`, muteHour: "알림 1시간 끄기", muteUntilOn: "알림 끄기 (다시 켤 때까지)",
    blocked: "알림이 시스템에서 막혀 있어요 · 알림 설정 열기", testNotification: "알림 시험", testTitle: "알림 시험", pair: "기기 연결…",
    devices: (count: number) => `연결된 기기 (${count})`, unpair: (name: string, date: string) => `${name} (${date} 연결) 끊기`,
    quit: "종료",
    pairHow: (url: string, code: string, minutes: number) => `폰이나 태블릿의 브라우저에서 이 주소를 열고 코드를 입력하세요.\n\n${url}\n\n코드: ${code}\n(${minutes}분 동안 한 번만 쓸 수 있어요)`,
    viewerOff: "원격 보기가 꺼져 있어요. 이 컴퓨터의 Wi-Fi 주소로 켜서 다시 실행해 주세요.\n\nnpm run app -- --viewer <Wi-Fi 주소>\n(이미 떠 있는 데몬에 붙었다면: agent-office daemon --viewer <Wi-Fi 주소>)",
    noCode: (problem: string) => `코드를 받지 못했어요 (${problem}).`, pairTitle: "기기 연결", ok: "확인",
    daemonUnreachable: (reason: string) => `데몬에 연결하지 못했어요. 다시 시도하고 있어요.\n\n${reason}`, withoutViewer: "원격 보기 없이 시작해요.",
  },

  /** The viewer's alerts on a phone or tablet: its banner, its sound and web push (alerts.ts, push.ts). */
  alerts: {
    soundOn: "알림 소리 켜짐", soundOff: "알림 소리 꺼짐", close: "닫기", pushOff: "이 기기에 알림 받기", pushOn: "이 기기에 알림 받는 중 · 끄기",
    pushDenied: "이 기기에서 알림이 막혀 있어요. 브라우저나 기기의 알림 설정에서 허용해 주세요.",
    pushNeedsHttps: "화면이 꺼져도 알림을 받으려면 HTTPS 주소(예: tailscale serve)로 열어 주세요.",
    pushNeedsInstall: "iPhone·iPad에서는 공유 → 홈 화면에 추가한 뒤, 그 아이콘으로 열어 알림을 켤 수 있어요.",
    pushUnsupported: "이 브라우저는 화면이 꺼졌을 때의 알림을 지원하지 않아요.", pushFailed: (reason: string) => `알림을 켜지 못했어요 (${reason})`,
  },

  /** Subscription limits and token counts (usage.ts, usage-panel.ts). */
  usage: {
    empty: "아직 사용량이나 한도가 기록되지 않았어요. 지원하는 에이전트에서 한 턴을 마친 뒤 이 패널을 다시 열어 주세요.",
    title: "사용량과 한도", limitsTitle: "구독 한도", tokensTitle: "토큰 사용량",
    periods: { "1": "오늘", "7": "7일", "30": "30일" } as Record<"1" | "7" | "30", string>,
    groups: { agent: "서비스별", project: "프로젝트별", model: "모델별" } as Record<"agent" | "project" | "model", string>,
    periodAria: "집계 기간", groupAria: "묶음 기준",
    summaryLimit: (label: string, percent: number, extra: number) => (extra > 0 ? `한도 · ${label} ${percent}% 외 ${extra}` : `한도 · ${label} ${percent}%`),
    summaryToday: (value: string) => `오늘 ${value}`, tokensShort: (total: string) => `${total} 토큰`,
    tokensBreakdown: (input: string, cached: string, write: string, output: string) => `입력 ${input} · 캐시 읽기 ${cached} · 캐시 쓰기 ${write} · 출력 ${output}`,
    resetsIn: (duration: string) => `${duration} 후 초기화`, resetPassed: "초기화 시각 지남", measuredAgo: (ago: string) => `${ago} 측정`,
    credits: (balance: string) => `크레딧 ${balance}`, quotaReached: "한도 도달", windowPrimary: "기본 창", windowSecondary: "보조 창",
    unnamedProject: "프로젝트 미지정", unnamedModel: "모델 미확인", emptyPeriod: "이 기간에 기록된 토큰이 없어요.",
    lowerBoundNote: "≥ 표시는 기록이 불완전해 확인된 최소 토큰 수만 보여 준다는 뜻이에요.",
  },
};

export type Messages = typeof ko;
