export class SoulLinkSocketClient {
  constructor(handlers) {
    this.handlers = handlers;
    this.ws = null;
    this.connected = false;
    this.lastJoinPayload = null;
  }

  connect() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}`;
    this.ws = new WebSocket(url);

    this.ws.onopen = () => {
      this.connected = true;
      if (this.handlers.onConnectionChange) this.handlers.onConnectionChange(true);
      if (this.lastJoinPayload) {
        this.send(this.lastJoinPayload);
      }
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ROOM_STATE' && this.handlers.onRoomState) {
          this.handlers.onRoomState(msg.room, msg.event);
        } else if (msg.type === 'PARTNER_POS' && this.handlers.onPartnerPos) {
          this.handlers.onPartnerPos(msg);
        } else if (msg.type === 'PARTNER_LEFT' && this.handlers.onPartnerLeft) {
          this.handlers.onPartnerLeft(msg);
        } else if (msg.type === 'ENFORCE_NICKNAME' && this.handlers.onEnforceNickname) {
          this.handlers.onEnforceNickname(msg);
        } else if (msg.type === 'MANDATORY_RELEASE' && this.handlers.onMandatoryRelease) {
          this.handlers.onMandatoryRelease(msg);
        } else if (msg.type === 'AUTH_REQUIRED' && this.handlers.onAuthRequired) {
          this.handlers.onAuthRequired(msg.message);
        } else if (msg.type === 'PLAYER_SCREEN' && this.handlers.onPlayerScreen) {
          this.handlers.onPlayerScreen(msg);
        } else if (msg.type === 'PLAYER_SCREEN_OFF' && this.handlers.onPlayerScreenOff) {
          this.handlers.onPlayerScreenOff(msg);
        } else if (msg.type === 'ROOM_DELETED' && this.handlers.onRoomDeleted) {
          this.handlers.onRoomDeleted(msg);
        } else if (msg.type === 'MY_ROOMS_LIST' && this.handlers.onMyRoomsList) {
          this.handlers.onMyRoomsList(Array.isArray(msg.rooms) ? msg.rooms : []);
        } else if (msg.type === 'COOP_FRAME' && this.handlers.onCoopFrame) {
          this.handlers.onCoopFrame(msg);
        } else if (msg.type === 'COOP_STREAM_ENDED' && this.handlers.onCoopStreamEnded) {
          this.handlers.onCoopStreamEnded(msg);
        } else if (msg.type === 'COOP_REMOTE_INPUT' && this.handlers.onCoopRemoteInput) {
          this.handlers.onCoopRemoteInput(msg);
        } else if (msg.type === 'COOP_REMOTE_TOUCH' && this.handlers.onCoopRemoteTouch) {
          this.handlers.onCoopRemoteTouch(msg);
        } else if (msg.type === 'COOP_RELEASE_ALL' && this.handlers.onCoopReleaseAll) {
          this.handlers.onCoopReleaseAll(msg);
        } else if (msg.type === 'PARTNER_PARTY_SYNC' && this.handlers.onPartnerPartySync) {
          this.handlers.onPartnerPartySync(msg);
        } else if (msg.type === 'COOP_STORY_PROGRESS' && this.handlers.onCoopStoryProgress) {
          this.handlers.onCoopStoryProgress(msg);
        } else if (msg.type === 'COOP_BATTLE_ARMED' && this.handlers.onCoopBattleArmed) {
          this.handlers.onCoopBattleArmed(msg);
        } else if (msg.type === 'COOP_BATTLE_STARTED' && this.handlers.onCoopBattleStarted) {
          this.handlers.onCoopBattleStarted(msg);
        } else if (msg.type === 'COOP_BATTLE_TURN_UPDATE' && this.handlers.onCoopBattleTurnUpdate) {
          this.handlers.onCoopBattleTurnUpdate(msg);
        } else if (msg.type === 'COOP_BATTLE_FRAME' && this.handlers.onCoopBattleFrame) {
          this.handlers.onCoopBattleFrame(msg);
        } else if (msg.type === 'COOP_BATTLE_REMOTE_INPUT' && this.handlers.onCoopBattleRemoteInput) {
          this.handlers.onCoopBattleRemoteInput(msg);
        } else if (msg.type === 'COOP_BATTLE_SYNC_BACK' && this.handlers.onCoopBattleSyncBack) {
          this.handlers.onCoopBattleSyncBack(msg);
        } else if (msg.type === 'COOP_LINK_REMOTE_INPUT' && this.handlers.onCoopLinkRemoteInput) {
          this.handlers.onCoopLinkRemoteInput(msg);
        } else if (msg.type === 'ERROR' && this.handlers.onError) {
          if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'BAD_PASSWORD' || msg.code === 'ROOM_CODE_REQUIRED') {
            this.lastJoinPayload = null;
          }
          this.handlers.onError(msg.message, msg.code);
        }
      } catch (err) {
        console.error('[WS] Erro ao processar mensagem:', err);
      }
    };

    this.ws.onclose = () => {
      this.connected = false;
      if (this.handlers.onConnectionChange) this.handlers.onConnectionChange(false);
      setTimeout(() => this.connect(), 2500);
    };
  }

  getBufferedAmount() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return this.ws.bufferedAmount || 0;
    }
    return 0;
  }

  send(payload) {
    if (payload.type === 'JOIN_ROOM' && payload.mode !== 'create') {
      this.lastJoinPayload = payload;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
}
