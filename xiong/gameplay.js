(() => {
  const $ = (selector) => document.querySelector(selector);
  const street = $('#streetScene');
  const cook = $('#cookScene');
  const playerWrap = $('#playerWrap');
  const shops = [...document.querySelectorAll('.shop')];

  const shopInfo = [
    { name: '老周肉铺', desc: '腊味、鲜肉与烟火气', title: '腊味小灶', sub: '从五花肉、鲜辣椒开始，炒出湖南香味' },
    { name: '洞庭鱼行', desc: '鲜鱼现挑，湖鲜当日到', title: '洞庭鱼头灶', sub: '取鱼头与调味料，做一道鲜香湘味' },
    { name: '巷口豆坊', desc: '手作豆腐与发酵豆豉', title: '豆香小灶', sub: '取豆腐、蒜瓣和酱料，慢慢煨出豆香' },
    { name: '百味香料', desc: '一巷辛香，找到你的味型', title: '百味调香台', sub: '从各种香料与酱汁开始搭配味道' }
  ];

  const kitchenItems = [
    { id: 'pork', name: '五花肉', emoji: '🥩', image: 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280613/pork.webp', kind: 'ingredient' },
    { id: 'chili', name: '鲜辣椒', emoji: '🌶️', image: 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/chili.webp' },
    { id: 'greens', name: '青菜', emoji: '🥬', image: 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/greens.webp', kind: 'ingredient' },
    { id: 'soy', name: '老抽', emoji: '🍶', image: 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/soy-sauce.webp', kind: 'sauce' },
    { id: 'douban', name: '豆豉辣酱', emoji: '🌶️', image: 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/chili-paste.webp', kind: 'sauce' }
  ];
  const itemById = Object.fromEntries(kitchenItems.map(item => [item.id, item]));
  const HEAT_LABELS = ['', '文火', '中火', '大火'];

  let x = 8;
  let facing = 1;
  let walking = false;
  let nearShop = -1;
  let heldIngredient = null;
  let selectedKitchenItemId = 'pork';
  let added = [];
  let heat = 1;
  let stirCount = 0;
  let walkTimer = null;

  let cameraStream = null;
  let handsModel = null;
  let cameraLoop = null;
  let cameraOn = false;
  let candidateGesture = '';
  let candidateSince = 0;
  let latchedGesture = '';
  let lastGestureAt = 0;
  let gestureHistory = [];
  let missingHandSince = 0;
  let unknownGestureSince = 0;
  let palmEnterStartedAt = 0;    // 街巷里张掌保持进店的计时
  let lastNoHandStatusAt = 0;

  // Pinch is edge-triggered: grab once when it starts, drop on release over the wok.
  let pinchActive = false;
  let pinchStartedAt = 0;
  let pinchActionDone = false;
  let pinchStartPoint = null;
  let lastPinchPoint = null;
  let lastHandPoint = null;
  let pinchGestureActive = false;
  let dishCreated = false;
  let kitchenLockUntil = 0;   // 翻炒/调火触发后的冷却截止时间

  // ---- 手势灵敏度参数（想再调手感，只改这里） ----
  const GESTURE = {
    smoothAlpha: 0.55,       // 关键点平滑系数：越大越跟手、越小越稳（0.3~0.7）
    historySize: 6,          // 参与投票的帧数
    historyRatio: 0.5,       // 手势需占的票数比例（越低越灵敏）
    fastPathVotes: 3,        // 连续 3 帧一致就直接判定
    pinchStart: 0.30,        // 捏合开始阈值（原 0.245，放宽）
    pinchHold: 0.42,         // 捏合保持阈值（滞回，避免抖动）
    fingerRatio: 1.08,       // 手指伸直判定（原 1.14，放宽）
    fingerMargin: 0.07,      // 伸直/弯曲的判定缓冲区：落在这段区间内视为“过渡中”，不触发动作
    thumbRatio: 1.08,        // 拇指张开判定
    thumbUpRatio: 1.06,      // 竖拇指：拇指伸直判定
    directionMin: 0.045,     // 横向最小位移
    directionRatio: 0.38,    // 食指横移 / 手掌尺度
    directionDominance: 1.2, // 横向需比纵向大多少倍
    dwell: { walk: 150, stop: 120, left: 160, right: 160, stir: 180, fire: 200, serve: 240, palm: 200 },
    dwellDefault: 170,       // 默认确认时长(ms)
    dwellGap: 160,           // 同一手势最短触发间隔(ms)
    pinchDwellCook: 130,     // 烹饪时捏合需保持的时长(ms)
    pinchDwellStreet: 380,   // 街巷里捏合进入店铺的时长(ms)
    palmEnterMs: 700,        // 街巷里张掌保持多久进入店铺(ms)
    kitchenLockMs: 500,      // 翻炒/调火触发后的冷却时间，防止两种手型互相串台
    handLostStopMs: 550      // 丢手多久后自动停止行走
  };
  let smoothedLandmarks = null;

  function setStatus(title, detail) {
    const titleEl = $('#gestureStatus');
    const detailEl = $('#gestureDetail');
    if (titleEl) titleEl.textContent = title;
    if (detailEl) detailEl.textContent = detail;
  }

  function getShopStops() {
    // These centers line up with the four shop entrances in the painted street background.
    return [15, 39, 65, 89];
  }

  function move(dir) {
    if (!street.classList.contains('hidden')) {
      facing = dir < 0 ? -1 : 1;
      x = Math.max(6, Math.min(94, x + dir * 4.5));
      updatePlayer();
      updateNearby();
    } else {
      cycleKitchenTarget(dir);
    }
  }

  function updatePlayer() {
    playerWrap.style.left = x + '%';
    playerWrap.style.transform = 'translateX(-50%)';
    const sprite = $('#player');
    // The image itself fills the now-bounded wrapper; do not apply an extra translateX.
    if (sprite) sprite.style.transform = `scaleX(${facing})`;

    const stops = getShopStops();
    const mapStops = [14, 40, 65, 90];
    let mapX = mapStops[0];
    if (x <= stops[0]) mapX = mapStops[0];
    else if (x >= stops[3]) mapX = mapStops[3];
    else {
      for (let i = 0; i < stops.length - 1; i++) {
        if (x >= stops[i] && x <= stops[i + 1]) {
          const span = Math.max(0.001, stops[i + 1] - stops[i]);
          const t = (x - stops[i]) / span;
          mapX = mapStops[i] + t * (mapStops[i + 1] - mapStops[i]);
          break;
        }
      }
    }
    $('#mapPlayer').style.left = mapX + '%';
  }

  function updateNearby() {
    const stops = getShopStops();
    const sceneWidth = street.getBoundingClientRect().width || 1200;
    // Door interaction zone is deliberately narrow: prompts only appear close to a door.
    const doorThreshold = Math.max(2.5, Math.min(3.2, 46 / sceneWidth * 100));
    let index = 0;
    for (let i = 1; i < stops.length; i++) {
      if (Math.abs(x - stops[i]) < Math.abs(x - stops[index])) index = i;
    }
    const distance = Math.abs(x - stops[index]);
    const newNear = distance <= doorThreshold ? index : -1;
    if (newNear !== nearShop) {
      nearShop = newNear;
      shops.forEach((shop, i) => shop.classList.toggle('nearby', i === nearShop));
    }
    const prompt = $('#shopPrompt');
    if (nearShop >= 0) {
      const info = shopInfo[nearShop];
      $('#promptName').textContent = info.name;
      $('#promptDesc').textContent = info.desc;
      prompt.classList.add('visible');
      $('#streetCaption').textContent = '你来到了' + info.name + '门前';
      $('#streetSubcaption').textContent = '已到门口；张开手掌并保持约0.7秒进店，或点击“进入店铺”';
    } else {
      prompt.classList.remove('visible');
      $('#streetCaption').textContent = '沿着青石路慢慢逛';
      $('#streetSubcaption').textContent = '走到店铺门前出现提示后，张开手掌保持约0.7秒进店';
    }
  }

  function face(dir) {
    if (street.classList.contains('hidden')) { cycleKitchenTarget(dir); return; }
    facing = dir < 0 ? -1 : 1;
    playerWrap.classList.remove('turning');
    void playerWrap.offsetWidth;
    playerWrap.classList.add('turning');
    updatePlayer();
    window.setTimeout(() => playerWrap.classList.remove('turning'), 220);
    setStatus(facing < 0 ? '已识别向左指向' : '已识别向右指向', '保持横向食指姿势可转向；握拳继续沿朝向行走');
    $('#streetCaption').textContent = facing < 0 ? '小熊朝左观察街巷' : '小熊朝右探索街巷';
  }

  function walkToShop(index) {
    if (street.classList.contains('hidden')) return;
    const target = getShopStops()[index];
    if (!Number.isFinite(target)) return;
    if (walkTimer) { clearInterval(walkTimer); walkTimer = null; }
    walking = false;
    playerWrap.classList.remove('walking');
    if (Math.abs(target - x) <= 0.5) {
      x = target; updatePlayer(); updateNearby();
      setStatus('已到店门前', '张开手掌并保持约0.7秒即可进店');
      return;
    }
    facing = target < x ? -1 : 1;
    walking = true;
    playerWrap.classList.add('walking');
    updatePlayer();
    $('#walkLabel').textContent = '正在前往店铺';
    setStatus('正在沿街前往', `小熊正前往${shopInfo[index].name}，到门口后张开手掌即可进店`);
    walkTimer = setInterval(() => {
      const delta = target - x;
      if (Math.abs(delta) <= 0.8) {
        x = target; walking = false;
        clearInterval(walkTimer); walkTimer = null;
        playerWrap.classList.remove('walking');
        $('#walkLabel').textContent = '按住前进';
        setStatus('已到店门前', '张开手掌并保持约0.7秒即可进店');
      } else {
        x += Math.sign(delta) * Math.min(0.85, Math.abs(delta));
      }
      updatePlayer(); updateNearby();
    }, 90);
  }

  function startWalk(on = true) {
    if (on && street.classList.contains('hidden')) return;
    if (on && walking && walkTimer) return;
    walking = Boolean(on);
    playerWrap.classList.toggle('walking', walking);
    $('#walkLabel').textContent = walking ? '行走中 · 松开停止' : '按住前进';
    setStatus(
      walking ? '行走手势已识别' : '手势控制已就绪',
      walking ? '保持握拳持续沿街行走；张开手掌或移开手后可停止' : '握拳行走 · 张掌停止 · 单食指水平指向转向；门口张掌进店'
    );
    if (walkTimer) { clearInterval(walkTimer); walkTimer = null; }
    if (!walking) return;

    const tick = () => {
      if (!walking) return;
      if (street.classList.contains('hidden')) { startWalk(false); return; }
      const beforeNearShop = nearShop;
      x = Math.max(8, Math.min(92, x + facing * 1.15));
      updatePlayer();
      updateNearby();
      // Stop once when entering a door's interaction zone, keeping the entry prompt stable.
      // After the player starts walking again, they can keep going past the shop.
      if (beforeNearShop < 0 && nearShop >= 0) {
        walking = false;
        if (walkTimer) clearInterval(walkTimer);
        walkTimer = null;
        playerWrap.classList.remove('walking');
        $('#walkLabel').textContent = '按住前进';
        setStatus('已停在店门前', `已到${shopInfo[nearShop].name}附近；张开手掌保持约0.7秒进店，继续握拳可走过店铺`);
        return;
      }
      if ((x <= 8 && facing < 0) || (x >= 92 && facing > 0)) {
        startWalk(false);
        setStatus('已到街巷边缘', '伸出食指朝另一侧转向，再握拳继续行走');
      }
    };
    tick();
    if (walking) walkTimer = setInterval(tick, 180);
  }

  function resetCookingForVisit() {
    heldIngredient = null;
    added = [];
    heat = 1;
    stirCount = 0;
    $('#ingredientCount').textContent = '0';
    dishCreated = false;
    $('#dishResultModal')?.classList.add('hidden');
    document.querySelectorAll('.kitchen-object').forEach(object => object.classList.remove('is-taken'));
    $('#cookFeedback').textContent = '看着🤏定位圆点对准插画，捏合拿取后移到中央炒锅松开';
    $('#fireBtn').textContent = '🔥 火候';
    $('#heatIndicator').textContent = HEAT_LABELS[heat];
    const pot = $('#potContent');
    pot.querySelectorAll('.pot-item').forEach(el => el.remove());
    pot.querySelector('.pot-placeholder')?.remove();
    const placeholder = document.createElement('span');
    placeholder.className = 'pot-placeholder';
    placeholder.textContent = '把食材移到锅里松开';
    pot.appendChild(placeholder);
    pot.style.filter = 'saturate(.9)';
    $('#fireGlow').className = 'fire-glow';
    $('#wokDropZone').classList.remove('drop-ready');
    syncCookingUI();
  }

  function enterShop() {
    if (nearShop < 0) {
      setStatus('还没走到店门口', '请继续沿街走，等店铺提示出现后张开手掌保持进店');
      $('#streetSubcaption').textContent = '离店门还有一段距离；先走到门前';
      return false;
    }
    const info = shopInfo[nearShop];
    if (walkTimer) { clearInterval(walkTimer); walkTimer = null; }
    walking = false;
    playerWrap.classList.remove('walking');
    $('#cookTitle').textContent = info.title;
    $('#cookSubtitle').textContent = '俯视灶台：在左侧案板或右侧酱料区捏合拿取，移至锅里松开下料';
    resetCookingForVisit();
    street.classList.add('hidden');
    cook.classList.remove('hidden');
    $('#modeLabel').textContent = '第一人称烹饪';
    setStatus('进入俯视灶台', '捏合取料并保持，移动到锅区后松开；捏合火候区可调火');
    return true;
  }

  function backStreet() {
    cook.classList.add('hidden');
    street.classList.remove('hidden');
    $('#modeLabel').textContent = '街巷探索';
    if (walking) startWalk(false);
    playerWrap.classList.remove('walking');
    updatePlayer();
    updateNearby();
    heldIngredient = null;
    syncCookingUI();
    setStatus('回到街巷', '握拳持续前进，单食指明确横指转向；站在门口张开手掌保持约0.7秒进店');
  }

  function syncCookingUI() {
    document.querySelectorAll('.kitchen-object').forEach(button => {
      button.classList.toggle('focus-target', button.dataset.kitchenItem === selectedKitchenItemId && !button.classList.contains('is-taken'));
    });
    const heldArtSlot = $('#heldEmoji');
    heldArtSlot.replaceChildren();
    if (heldIngredient?.image) {
      const heldImg = document.createElement('img');
      heldImg.src = heldIngredient.image;
      heldImg.alt = heldIngredient.name;
      heldArtSlot.appendChild(heldImg);
    } else {
      const empty = document.createElement('span'); empty.className = 'held-empty'; empty.textContent = '空手';
      heldArtSlot.appendChild(empty);
    }
    $('#heldIngredientName').textContent = heldIngredient ? heldIngredient.name : '空手';
    $('#heldIngredient').classList.toggle('holding', Boolean(heldIngredient));
    $('#handCursorEmoji').textContent = heldIngredient ? heldIngredient.emoji : '🤏';
    $('#handCursor').classList.toggle('visible', Boolean(heldIngredient) && cameraOn && !cook.classList.contains('hidden'));
    $('#actionHint').textContent = heldIngredient
      ? `手中：${heldIngredient.name}。保持捏合移动到中央炒锅，松开手指下锅。`
      : '捏合左侧食材或右侧酱料拿取；捏合火候区调火；三指或翻炒区可翻炒。';
  }

  function cycleKitchenTarget(dir) {
    if (cook.classList.contains('hidden')) return;
    const buttons = [...document.querySelectorAll('.kitchen-object')];
    if (!buttons.length) return;
    let index = buttons.findIndex(button => button.dataset.kitchenItem === selectedKitchenItemId);
    index = (index + dir + buttons.length) % buttons.length;
    selectedKitchenItemId = buttons[index].dataset.kitchenItem;
    syncCookingUI();
    const item = itemById[selectedKitchenItemId];
    $('#cookFeedback').textContent = `键盘定位：${item.name}；Enter 可拿取`;
  }

  function acquireKitchenItem(id) {
    const item = itemById[id];
    const sourceButton = document.querySelector(`[data-kitchen-item="${id}"]`);
    if (!item || sourceButton?.classList.contains('is-taken')) return;
    if (heldIngredient && heldIngredient.id !== id) {
      document.querySelector(`[data-kitchen-item="${heldIngredient.id}"]`)?.classList.remove('is-taken');
      $('#cookFeedback').textContent = `已放回${heldIngredient.name}，拿起${item.name}`;
    } else {
      $('#cookFeedback').textContent = `拿起${item.name}；保持捏合移动到锅区，松开下料`;
    }
    sourceButton?.classList.add('is-taken');
    heldIngredient = item;
    selectedKitchenItemId = id;
    syncCookingUI();
    setStatus('已拿起' + item.name, '保持拇指与食指捏合，移动到中央锅区后松开');
  }

  function pickUpOrDropIngredient() {
    if (cook.classList.contains('hidden')) { enterShop(); return; }
    if (heldIngredient) {
      dropHeldItemIntoWok();
      return;
    }
    acquireKitchenItem(selectedKitchenItemId || 'pork');
  }

  function dropHeldItemIntoWok() {
    if (!heldIngredient) {
      $('#cookFeedback').textContent = '先捏合左侧食材或右侧酱料拿起来';
      return;
    }
    const itemInfo = heldIngredient;
    added.push(itemInfo);
    $('#ingredientCount').textContent = String(added.length);
    const pot = $('#potContent');
    pot.querySelector('.pot-placeholder')?.remove();
    const item = document.createElement('span');
    item.className = 'pot-item';
    const foodArt = document.createElement('img');
    foodArt.src = itemInfo.image;
    foodArt.alt = itemInfo.name;
    item.appendChild(foodArt);
    const idx = added.length - 1;
    const positions = [
      [37,32], [58,38], [28,51], [48,58], [64,56], [39,67], [52,28], [24,40], [68,45], [43,45]
    ];
    const [left, top] = positions[idx % positions.length];
    item.style.left = `calc(${left}% - 11%)`;
    item.style.top = `calc(${top}% - 10%)`;
    item.style.transform = `rotate(${(idx * 31) % 50 - 25}deg)`;
    item.title = itemInfo.name;
    pot.appendChild(item);
    pot.style.filter = heat === 3 ? 'saturate(1.35) brightness(1.08)' : heat === 1 ? 'saturate(.9)' : 'saturate(1.1)';
    heldIngredient = null;
    $('#cookFeedback').textContent = `${itemInfo.name}入锅！${itemInfo.kind === 'sauce' ? '酱香开始融合' : '锅气渐渐起来了'}`;
    $('#wokDropZone').classList.remove('drop-ready');
    syncCookingUI();
    setStatus('下料成功', `锅里已有 ${added.length} 样食材 / 调味；继续取料或翻炒`);
  }

  function stir() {
    if (cook.classList.contains('hidden')) return;
    if (!added.length) {
      $('#cookFeedback').textContent = '先拿取食材或酱料下锅，再开始翻炒';
      return;
    }
    stirCount++;
    $('#potContent').animate(
      [{ transform: 'rotate(0deg)' }, { transform: 'rotate(4deg)' }, { transform: 'rotate(-4deg)' }, { transform: 'rotate(0deg)' }],
      { duration: 550 }
    );
    document.querySelectorAll('.pot-item').forEach((element, i) => {
      element.animate(
        [{ translate: '0 0', rotate: '0deg' }, { translate: `${i % 2 ? 8 : -8}px -5px`, rotate: '35deg' }, { translate: '0 0', rotate: '0deg' }],
        { duration: 550 }
      );
    });
    $('#cookFeedback').textContent = `翻炒第 ${stirCount} 次 · 食材与酱汁正在融合`;
    setStatus('正在翻炒', '捏合锅旁翻炒区，或伸出三指继续翻炒');
  }

  function changeHeat() {
    if (cook.classList.contains('hidden')) return;
    heat = heat % 3 + 1;
    $('#heatIndicator').textContent = HEAT_LABELS[heat];
    $('#fireBtn').textContent = ['🔥 调整火候', '🔥 文火', '🔥 中火', '🔥 大火'][heat];
    $('#cookFeedback').textContent = ['', '文火慢煨，香味渐浓', '中火翻炒，滋滋作响', '大火爆香！锅气十足'][heat];
    $('#potContent').style.filter = heat === 3 ? 'saturate(1.35) brightness(1.08)' : heat === 1 ? 'saturate(.9)' : 'saturate(1.1)';
    $('#fireGlow').className = 'fire-glow' + (heat === 2 ? ' hot-2' : heat === 3 ? ' hot-3' : '');
    setStatus('火候已调整', `${HEAT_LABELS[heat]} · 继续添料并翻炒`);
  }

  function finishDish() {
    if (cook.classList.contains('hidden')) return;
    const ingredients = added.filter(item => item.kind === 'ingredient');
    const sauces = added.filter(item => item.kind === 'sauce');
    if (ingredients.length < 1 || added.length < 2) {
      $('#cookFeedback').textContent = '再加入一样食材或酱料，锅里有两样东西就能成菜';
      setStatus('还差一点食材', '至少加入一项食材和另一项食材 / 酱料后再完成出锅');
      return;
    }
    if (stirCount < 1) {
      $('#cookFeedback').textContent = '先翻炒一次，让食材与酱汁融合，再完成出锅';
      setStatus('还需要翻炒', '捏合翻炒区或用三指翻炒一次');
      return;
    }

    const ids = new Set(added.map(item => item.id));
    const hasPork = ids.has('pork');
    const hasChili = ids.has('chili');
    const hasGreens = ids.has('greens');
    let title, image, story;
    if (hasPork && hasChili) {
      title = ids.has('douban') ? '豆豉辣椒小炒肉' : '湖南辣椒小炒肉';
      image = 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/southern-pork.webp';
      story = '五花肉煸出油香，鲜辣椒带出湖南风味，趁热下饭最合适。';
    } else if (!hasPork && hasGreens) {
      title = hasChili ? '香辣青菜小炒' : '酱香清炒时蔬';
      image = 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/dongting-greens.webp';
      story = '青菜清香裹着酱汁，辣椒提鲜，颜色清亮，口感爽脆。';
    } else if (hasPork) {
      title = ids.has('douban') ? '豆豉酱香小炒肉' : '湘味酱香小炒肉';
      image = 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/southern-pork.webp';
      story = '肉片吸收了酱汁与锅气，口味厚实，是一道家常湘味。';
    } else {
      title = '红椒下饭小炒';
      image = 'https://res.cloudinary.com/svhxeuf7/image/upload/v1796280612/dongting-greens.webp';
      story = '蔬香与辣味在锅中融合，适合配一碗热米饭。';
    }
    const score = Math.min(100, 62 + ingredients.length * 8 + sauces.length * 5 + Math.min(stirCount, 4) * 3 + (heat === 2 ? 5 : heat === 3 ? 2 : 0));
    const grade = score >= 90 ? '掌勺高手 · 锅气十足' : score >= 80 ? '湘味出色 · 香气满满' : score >= 70 ? '家常好味 · 继续精进' : '初次开锅 · 已有雏形';
    $('#dishResultTitle').textContent = title;
    $('#dishResultImage').src = image;
    $('#dishResultImage').alt = title + '成品插画';
    $('#dishResultSummary').textContent = story + ` 本次火候：${HEAT_LABELS[heat]}；翻炒 ${stirCount} 次。`;
    $('#dishResultGrade').textContent = `掌勺评分：${score} · ${grade}`;
    $('#dishResultIngredients').textContent = `用到：${added.map(item => item.name).join('、')}`;
    $('#dishResultModal').classList.remove('hidden');
    dishCreated = true;
    $('#cookFeedback').textContent = '成品已完成！可以继续调整，或端菜回街巷';
    setStatus('成品已生成', `${title} · ${score} 分`);
  }

  function closeDishResult() { $('#dishResultModal').classList.add('hidden'); }

  function gesture(name) {
    const key = String(name || '').toLowerCase();
    if (['walk','forward','walking','fist'].includes(key)) {
      if (cook.classList.contains('hidden')) startWalk(true);
      else setStatus('握拳已识别', '烹饪时不会移动小熊；伸出三指翻炒，张开手掌调火候');
    } else if (['palm','open_hand','openhand'].includes(key)) {
      // 张掌：街巷里是“停”，灶台前是“调火候”
      if (cook.classList.contains('hidden')) startWalk(false);
      else changeHeat();
    } else if (['stop','idle','open_palm','open-palm','none'].includes(key)) {
      if (cook.classList.contains('hidden')) startWalk(false);
      else setStatus('手势已松开', heldIngredient ? `手中仍拿着${heldIngredient.name}，移动到锅区松开即可下料` : '捏合食材或酱料取用');
    } else if (['left','point_left','point-left','turn_left'].includes(key)) {
      if (cook.classList.contains('hidden')) face(-1);
      else cycleKitchenTarget(-1);
    } else if (['right','point_right','point-right','turn_right'].includes(key)) {
      if (cook.classList.contains('hidden')) face(1);
      else cycleKitchenTarget(1);
    } else if (['confirm','enter','pinch','select'].includes(key)) {
      if (cook.classList.contains('hidden')) enterShop();
      else pickUpOrDropIngredient();
    } else if (['stir','mix','rotate'].includes(key)) {
      stir();
    } else if (['serve','finish','plate','thumbs_up','thumb_up'].includes(key)) {
      // 竖拇指出锅：街巷里按握拳处理（继续行走），烹饪时才端菜
      if (cook.classList.contains('hidden')) startWalk(true);
      else if (!$('#dishResultModal').classList.contains('hidden')) setStatus('成品已出锅', '点“端菜回街巷”收起成品，或继续调整锅里的菜');
      else finishDish();
    } else if (['fire','heat'].includes(key)) {
      changeHeat();
    } else {
      setStatus('已收到手势：' + key, '如需映射，请在 gesture() 中补充对应标签');
    }
  }

  // Public bridge retained for existing external gesture integration.
  window.handleRecognizedGesture = gesture;
  window.foodWarsGestureControls = {
    walk: () => startWalk(true), stop: () => startWalk(false),
    turnLeft: () => gesture('left'), turnRight: () => gesture('right'),
    confirm: () => gesture('confirm'), stir: () => stir(), fire: () => changeHeat(),
    serve: () => gesture('serve'), finish: finishDish,
    nextIngredient: () => cycleKitchenTarget(1), pickupOrDrop: () => pickUpOrDropIngredient()
  };
  window.dispatchEvent(new CustomEvent('foodwars:gesture-ready'));
  window.addEventListener('foodwars:gesture', event => gesture(event.detail?.gesture || event.detail));

  document.addEventListener('keydown', event => {
    if (['ArrowLeft','ArrowRight','ArrowUp',' ','Enter'].includes(event.key)) event.preventDefault();
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
    if (event.key === 'ArrowUp') { if (cook.classList.contains('hidden')) startWalk(true); else pickUpOrDropIngredient(); }
    if (event.key === ' ') { if (cook.classList.contains('hidden')) startWalk(false); else stir(); }
    if (event.key === 'Enter') { if (cook.classList.contains('hidden')) enterShop(); else pickUpOrDropIngredient(); }
    if (event.key.toLowerCase() === 's') stir();
    if (event.key.toLowerCase() === 'f') changeHeat();
  });

  $('#turnLeft').addEventListener('click', () => move(-1));
  $('#turnRight').addEventListener('click', () => move(1));
  const walkButton = $('#walkToggle');
  walkButton.addEventListener('pointerdown', event => { event.preventDefault(); startWalk(true); });
  ['pointerup','pointercancel','pointerleave'].forEach(type => walkButton.addEventListener(type, () => startWalk(false)));
  $('#enterShopBtn').addEventListener('click', enterShop);
  shops.forEach((shop, index) => shop.addEventListener('click', () => walkToShop(index)));
  document.querySelectorAll('[data-map-shop]').forEach(node => {
    node.addEventListener('click', () => walkToShop(Number(node.dataset.mapShop)));
  });
  $('#backToStreet').addEventListener('click', backStreet);
  document.querySelectorAll('.kitchen-object').forEach(button => {
    button.addEventListener('click', () => acquireKitchenItem(button.dataset.kitchenItem));
  });
  $('#wokDropZone').addEventListener('click', () => {
    if (heldIngredient) dropHeldItemIntoWok();
    else $('#cookFeedback').textContent = '先从左侧拿食材，或从右侧拿酱料';
  });
  $('#fireZone').addEventListener('click', changeHeat);
  $('#stirZone').addEventListener('click', stir);
  $('#pickupIngredient').addEventListener('click', pickUpOrDropIngredient);
  $('#stirBtn').addEventListener('click', stir);
  $('#fireBtn').addEventListener('click', changeHeat);
  $('#finishDishBtn').addEventListener('click', finishDish);
  $('#closeDishResult').addEventListener('click', closeDishResult);
  $('#continueCooking').addEventListener('click', closeDishResult);
  $('#serveDishBtn').addEventListener('click', () => { closeDishResult(); backStreet(); });
  $('#dishResultModal').addEventListener('click', event => { if (event.target === $('#dishResultModal')) closeDishResult(); });

  const modal = $('#helpModal');
  $('#helpBtn').addEventListener('click', () => modal.classList.remove('hidden'));
  $('#closeHelp').addEventListener('click', () => modal.classList.add('hidden'));
  $('#closeHelpBottom').addEventListener('click', () => modal.classList.add('hidden'));
  modal.addEventListener('click', event => { if (event.target === modal) modal.classList.add('hidden'); });

  function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  // 关键点指数平滑：滤掉轻微抖动，手势判定会稳定很多
  function smoothLandmarks(lm) {
    if (!smoothedLandmarks || smoothedLandmarks.length !== lm.length) {
      smoothedLandmarks = lm.map(p => ({ x: p.x, y: p.y, z: p.z }));
      return smoothedLandmarks;
    }
    const a = GESTURE.smoothAlpha;
    for (let i = 0; i < lm.length; i++) {
      smoothedLandmarks[i].x += (lm[i].x - smoothedLandmarks[i].x) * a;
      smoothedLandmarks[i].y += (lm[i].y - smoothedLandmarks[i].y) * a;
      smoothedLandmarks[i].z += (lm[i].z - smoothedLandmarks[i].z) * a;
    }
    return smoothedLandmarks;
  }
  function extendedFinger(lm, tip, pip) {
    // 用指尖到手腕 / 指节到手腕的距离比值，抵消手掌远近带来的尺度变化
    return fingerRatioOf(lm, tip, pip) > GESTURE.fingerRatio;
  }
  function fingerRatioOf(lm, tip, pip) {
    return distance(lm[tip], lm[0]) / Math.max(distance(lm[pip], lm[0]), 1e-6);
  }
  function gestureFromLandmarks(lm) {
    const palmWidth = distance(lm[5], lm[17]);
    const handScale = Math.max(distance(lm[0], lm[9]), palmWidth, 0.065);
    const pinchGap = distance(lm[4], lm[8]) / handScale;

    // 捏合用两段阈值（滞回）：进入难一点、保持宽松，避免边缘反复抖动
    if (pinchGestureActive) {
      if (pinchGap <= GESTURE.pinchHold) return { key: 'pinch', label: '捏合保持：拿取 / 下料' };
      pinchGestureActive = false;
    }
    if (pinchGap < GESTURE.pinchStart) {
      pinchGestureActive = true;
      return { key: 'pinch', label: '拇指与食指捏合：拿取 / 确认' };
    }

    // 逐指算“伸直度”，并留一段缓冲区：落在缓冲区内算“过渡中”，不触发动作
    const ratios = [
      fingerRatioOf(lm, 8, 6), fingerRatioOf(lm, 12, 10),
      fingerRatioOf(lm, 16, 14), fingerRatioOf(lm, 20, 18)
    ];
    const margin = GESTURE.fingerMargin;
    const extended = ratios.map(value => value > GESTURE.fingerRatio + margin);
    const curled = ratios.map(value => value < GESTURE.fingerRatio - margin);
    const count = extended.filter(Boolean).length;
    const thumbOpen = distance(lm[4], lm[5]) > distance(lm[3], lm[5]) * GESTURE.thumbRatio;

    // 无名指 / 小指处于半伸状态时，正是“三指翻炒”和“四指调火”最容易糊在一起的位置：
    // 这一帧直接判为不明确，宁可少响应一次，也不要两个动作来回乱跳。
    if ((!extended[2] && !curled[2]) || (!extended[3] && !curled[3])) return null;

    if (count === 0) {
      // 四指握拳但拇指竖起 → 出锅装盘（烹饪时）；街巷里仍然当握拳行走处理
      const thumbStraight = distance(lm[4], lm[17]) > distance(lm[2], lm[17]) * GESTURE.thumbUpRatio;
      const thumbUp = lm[4].y < lm[3].y && lm[4].y < lm[5].y - handScale * 0.04;
      if (thumbStraight && thumbUp) return { key: 'serve', label: '竖拇指：端菜出锅' };
      return { key: 'walk', label: '握拳：持续行走' };
    }
    // 五指全开（拇指也张开）→ 街巷里停止行走、灶台前调火候
    if (count === 4 && thumbOpen) return { key: 'palm', label: '张掌：停止行走 / 调火候' };

    // 只伸食指并明确横向 → 转向
    if (count === 1 && extended[0]) {
      const dx = lm[8].x - lm[5].x;
      const dy = lm[8].y - lm[5].y;
      const horizontal = Math.abs(dx) > Math.max(GESTURE.directionMin, handScale * GESTURE.directionRatio)
        && Math.abs(dx) > Math.abs(dy) * GESTURE.directionDominance;
      if (horizontal) {
        // 预览画面是镜像的：原始 X 正值对应玩家看到的左侧
        return dx > 0
          ? { key: 'left', label: '食指朝画面左侧：转向左' }
          : { key: 'right', label: '食指朝画面右侧：转向右' };
      }
      return null;
    }
    // 三指（食指 + 中指 + 无名指，小指收着）→ 翻炒
    if (extended[0] && extended[1] && extended[2] && curled[3]) return { key: 'stir', label: '三指：翻炒' };
    // 四指伸直但拇指收着：夹在翻炒和调火之间，不触发任何动作
    return null;
  }

  function stableGestureFromHistory() {
    if (!gestureHistory.length) return null;
    // 快速通道：最新连续几帧完全一致 → 立刻判定，手感更跟手
    const recent = gestureHistory.slice(-GESTURE.fastPathVotes);
    if (recent.length === GESTURE.fastPathVotes && recent.every(item => item && item.key === recent[0].key)) {
      return recent[recent.length - 1];
    }
    const counts = new Map();
    for (const item of gestureHistory) if (item) counts.set(item.key, (counts.get(item.key) || 0) + 1);
    let bestKey = null, bestCount = 0;
    for (const [key, count] of counts) if (count > bestCount) { bestKey = key; bestCount = count; }
    const required = Math.max(2, Math.ceil(gestureHistory.length * GESTURE.historyRatio));
    if (!bestKey || bestCount < required) return null;
    return [...gestureHistory].reverse().find(item => item && item.key === bestKey) || null;
  }

  function cameraPointInWorkspace(lm) {
    const workspace = $('#kitchenWorkspace');
    if (!workspace || cook.classList.contains('hidden')) return null;
    const rect = workspace.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    // Preview mirrors the front camera, so convert the raw horizontal coordinate to preview space.
    const rawX = (lm[4].x + lm[8].x) / 2;
    const rawY = (lm[4].y + lm[8].y) / 2;
    const nx = 1 - rawX;
    const ny = rawY;
    return { x: rect.left + nx * rect.width, y: rect.top + ny * rect.height, nx, ny };
  }

  function pointInsideElement(point, selector) {
    if (!point) return false;
    const element = typeof selector === 'string' ? $(selector) : selector;
    if (!element) return false;
    const rect = element.getBoundingClientRect();
    return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
  }

  function findKitchenObjectAtPoint(point) {
    if (!point) return null;
    let best = null;
    let bestDistance = Infinity;
    for (const object of document.querySelectorAll('.kitchen-object:not(.is-taken)')) {
      const rect = object.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const dx = point.x - centerX;
      const dy = point.y - centerY;
      const rx = rect.width * 0.60 + 8;
      const ry = rect.height * 0.58 + 8;
      if (Math.abs(dx) <= rx && Math.abs(dy) <= ry) {
        const normalizedDistance = (dx / rx) ** 2 + (dy / ry) ** 2;
        if (normalizedDistance < bestDistance) { best = object; bestDistance = normalizedDistance; }
      }
    }
    return best;
  }

  function updateHandCursor(point) {
    const cursor = $('#handCursor');
    if (!point || cook.classList.contains('hidden')) {
      cursor.classList.remove('visible');
      $('#wokDropZone').classList.remove('drop-ready');
      document.querySelectorAll('.kitchen-object').forEach(object => object.classList.remove('cursor-target'));
      return;
    }
    cursor.style.left = `${point.nx * 100}%`;
    cursor.style.top = `${point.ny * 100}%`;
    // Keep the pinch cursor visible even before grabbing, so the player can aim at an object.
    cursor.classList.toggle('visible', cameraOn && !cook.classList.contains('hidden'));
    $('#handCursorEmoji').textContent = heldIngredient ? heldIngredient.emoji : '🤏';
    const hovered = findKitchenObjectAtPoint(point);
    document.querySelectorAll('.kitchen-object').forEach(object => object.classList.toggle('cursor-target', object === hovered));
    $('#wokDropZone').classList.toggle('drop-ready', Boolean(heldIngredient) && pointInsideElement(point, $('#wokDropZone')));
  }

  function handleKitchenPinchStart(point) {
    if (!point) {
      setStatus('已识别捏合', '请把捏合点移动到左侧食材、右侧酱料或火候区域');
      return;
    }
    const object = findKitchenObjectAtPoint(point);
    if (object) {
      acquireKitchenItem(object.dataset.kitchenItem);
      return;
    }
    if (pointInsideElement(point, '#fireZone')) { changeHeat(); return; }
    if (pointInsideElement(point, '#stirZone')) { stir(); return; }
    if (pointInsideElement(point, '#wokDropZone')) {
      $('#cookFeedback').textContent = heldIngredient ? `拿着${heldIngredient.name}；松开手指就会下锅` : '先捏合左侧食材或右侧酱料拿取';
      return;
    }
    $('#cookFeedback').textContent = heldIngredient
      ? `手中是${heldIngredient.name}；移到中央炒锅上方再松开`
      : '捏合点落在空白处；请移到案板食材或酱料瓶上';
  }

  function onCameraResults(results) {
    if (!cameraOn) return;
    const now = performance.now();
    const lm = results.multiHandLandmarks?.[0];

    if (!lm) {
      if (!missingHandSince) missingHandSince = now;
      smoothedLandmarks = null;
      gestureHistory = [];
      candidateGesture = '';
      candidateSince = 0;
      pinchGestureActive = false;
      if (pinchActive) {
        pinchActive = false;
        pinchActionDone = false;
        pinchStartedAt = 0;
        pinchStartPoint = null;
        lastPinchPoint = null;
      }
      updateHandCursor(null);
      if (now - missingHandSince > 180 && now - lastNoHandStatusAt > 600) {
        $('#cameraHint').textContent = '请把手放入镜头画面，并保持动作清晰';
        lastNoHandStatusAt = now;
      }
      if (walking && now - missingHandSince >= GESTURE.handLostStopMs) {
        startWalk(false);
        latchedGesture = '';
        setStatus('行走已安全停止', '摄像头暂时没有识别到手；重新举手并保持握拳即可继续');
      }
      if (now - missingHandSince >= GESTURE.handLostStopMs) latchedGesture = '';
      return;
    }

    missingHandSince = 0;
    const smoothLm = smoothLandmarks(lm);
    const point = cameraPointInWorkspace(smoothLm);
    lastHandPoint = point;
    const rawGesture = gestureFromLandmarks(smoothLm);

    // Pinch-start picks up an object. Keeping the pinch closed moves the held object;
    // releasing it while over the wok drops the object into the pan.
    // 街巷：站在店门口张开手掌并保持 → 进店（替代原来的捏合，避免握拳→捏合过渡时误判）
    if (cook.classList.contains('hidden') && rawGesture?.key === 'palm' && nearShop >= 0) {
      gestureHistory = [];
      candidateGesture = '';
      candidateSince = 0;
      unknownGestureSince = 0;
      if (walking) startWalk(false);
      if (!palmEnterStartedAt) palmEnterStartedAt = now;
      const held = now - palmEnterStartedAt;
      const left = Math.max(0, Math.ceil((GESTURE.palmEnterMs - held) / 100) / 10);
      $('#cameraHint').textContent = '正在进店 · 保持张掌 ' + left.toFixed(1) + 's';
      if (held >= GESTURE.palmEnterMs) {
        palmEnterStartedAt = 0;
        enterShop();
      }
      return;
    }
    palmEnterStartedAt = 0;

    if (rawGesture?.key === 'pinch') {
      gestureHistory = [];
      candidateGesture = '';
      candidateSince = 0;
      unknownGestureSince = 0;
      if (!pinchActive) {
        pinchActive = true;
        pinchStartedAt = now;
        pinchStartPoint = point;
        pinchActionDone = false;
      }
      lastPinchPoint = point;
      if (!cook.classList.contains('hidden')) updateHandCursor(point);
      $('#cameraHint').textContent = cook.classList.contains('hidden')
        ? '进店请把手张开（张掌）并保持约0.7秒；捏合只用于灶台取料'
        : (heldIngredient ? '已拿起 ' + heldIngredient.name + ' · 看着圆点移到锅心，再松开手指' : '先看工作台里的🤏圆点；对准食材 / 酱料捏合约0.17秒拿起');

      const dwell = cook.classList.contains('hidden') ? GESTURE.pinchDwellStreet : GESTURE.pinchDwellCook;
      if (!pinchActionDone && now - pinchStartedAt >= dwell) {
        pinchActionDone = true;
        if (cook.classList.contains('hidden')) {
          setStatus('进店请改用张掌', '捏合只用于灶台取料；站在门口张开手掌并保持约0.7秒即可进店');
          $('#streetSubcaption').textContent = '站在门口张开手掌并保持约0.7秒进店';
        } else {
          handleKitchenPinchStart(pinchStartPoint);
          // Reposition the held-object cursor at the current hand location.
          updateHandCursor(point);
        }
      }
      return;
    }

    // Pinch was released. Only a release over the wok counts as dropping the held item.
    if (pinchActive) {
      const releasePoint = lastPinchPoint || point;
      if (!cook.classList.contains('hidden') && pinchActionDone && heldIngredient && pointInsideElement(releasePoint, '#wokDropZone')) {
        dropHeldItemIntoWok();
      }
      pinchActive = false;
      pinchStartedAt = 0;
      pinchActionDone = false;
      pinchStartPoint = null;
      lastPinchPoint = null;
      latchedGesture = '';
    }

    if (!rawGesture) {
      // 单帧判不出来时不再清空历史，只记一票“空”，避免手一抖就前功尽弃
      gestureHistory.push(null);
      if (gestureHistory.length > GESTURE.historySize) gestureHistory.shift();
      candidateGesture = '';
      candidateSince = 0;
      if (!unknownGestureSince) unknownGestureSince = now;
      $('#cameraHint').textContent = '手势不明确：请只伸食指指向，或捏合取料，或清楚地张开五指';
      if (now - unknownGestureSince >= 280) latchedGesture = '';
      if (walking && now - unknownGestureSince >= 650) startWalk(false);
      return;
    }
    unknownGestureSince = 0;
    if (!cook.classList.contains('hidden')) updateHandCursor(point);

    gestureHistory.push(rawGesture);
    if (gestureHistory.length > GESTURE.historySize) gestureHistory.shift();
    const stable = stableGestureFromHistory();
    if (!stable) {
      $('#cameraHint').textContent = rawGesture.label + ' · 正在稳定识别…';
      return;
    }
    $('#cameraHint').textContent = stable.label + ' · 保持动作稳定';

    // 翻炒 / 调火刚执行过：短暂冷却，手型在两者之间过渡时不再连续误触
    if (['stir','fire','palm'].includes(stable.key) && now < kitchenLockUntil) {
      $('#cameraHint').textContent = stable.label + ' · 刚操作过，稍等半秒';
      return;
    }

    if (candidateGesture !== stable.key) {
      candidateGesture = stable.key;
      candidateSince = now;
      // A clearly different stable pose releases the previous one-shot action latch.
      if (latchedGesture !== stable.key) latchedGesture = '';
      return;
    }

    const dwell = GESTURE.dwell[stable.key] ?? GESTURE.dwellDefault;
    const minGap = GESTURE.dwellGap;
    if (now - candidateSince >= dwell && latchedGesture !== stable.key && now - lastGestureAt >= minGap) {
      latchedGesture = stable.key;
      lastGestureAt = now;
      if (['stir','fire','palm'].includes(stable.key)) kitchenLockUntil = now + GESTURE.kitchenLockMs;
      gesture(stable.key);
    }
  }

  async function toggleCamera() {
    if (cameraOn) { stopCamera(); return; }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('摄像头不可用', '请使用 localhost 或 HTTPS；键盘与界面按钮仍可操作');
      return;
    }
    $('#cameraPanel').classList.remove('hidden');
    $('#cameraToggle').textContent = '关闭摄像头';
    $('#cameraHint').textContent = '正在请求摄像头权限…';
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      const video = $('#gestureVideo');
      video.srcObject = cameraStream;
      await video.play();
      if (!window.Hands) throw new Error('MediaPipe Hands 未加载，请检查网络后刷新页面。');
      handsModel = new window.Hands({ locateFile: file => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}` });
      handsModel.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.5, minTrackingConfidence: 0.45 });
      handsModel.onResults(onCameraResults);
      cameraOn = true;
      $('#cameraDot').classList.add('live');
      setStatus('摄像头手势已连接', '握拳行走 · 张掌停止 · 单食指横指转向 · 门口张掌进店');
      let lastTime = -1;
      const frame = async () => {
        if (!cameraOn || !handsModel) return;
        if (video.readyState >= 2 && video.currentTime !== lastTime) {
          lastTime = video.currentTime;
          try { await handsModel.send({ image: video }); } catch (error) { console.warn(error); }
        }
        cameraLoop = requestAnimationFrame(frame);
      };
      frame();
    } catch (error) {
      console.error(error);
      stopCamera();
      $('#cameraPanel').classList.remove('hidden');
      $('#cameraHint').textContent = error.message || '摄像头启动失败';
      setStatus('摄像头未启动', '请检查权限、HTTPS / localhost 和网络');
    }
  }

  function stopCamera() {
    cameraOn = false;
    if (cameraLoop) cancelAnimationFrame(cameraLoop);
    cameraLoop = null;
    if (handsModel) { try { handsModel.close(); } catch (_) {} handsModel = null; }
    if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
    cameraStream = null;
    const video = $('#gestureVideo');
    if (video) video.srcObject = null;
    if (walking) startWalk(false);
    pinchActive = false;
    pinchGestureActive = false;
    pinchActionDone = false;
    pinchStartedAt = 0;
    pinchStartPoint = null;
    lastPinchPoint = null;
    lastHandPoint = null;
    $('#cameraDot').classList.remove('live');
    $('#cameraToggle').textContent = '开启摄像头手势';
    $('#cameraPanel').classList.add('hidden');
    $('#handCursor').classList.remove('visible');
    $('#wokDropZone').classList.remove('drop-ready');
    candidateGesture = '';
    candidateSince = 0;
    latchedGesture = '';
    gestureHistory = [];
    missingHandSince = 0;
    unknownGestureSince = 0;
    syncCookingUI();
    setStatus('手势控制已就绪', '可用键盘、界面按钮或摄像头手势');
  }

  $('#cameraToggle').addEventListener('click', toggleCamera);
  $('#cameraClose').addEventListener('click', stopCamera);
  window.addEventListener('beforeunload', stopCamera);
  window.addEventListener('resize', () => { updatePlayer(); updateNearby(); });

  // ---- 背景音乐：浏览器禁止无交互自动播放，所以第一次点击/触摸页面时开始 ----
  const bgm = $('#bgm');
  const bgmToggle = $('#bgmToggle');
  let bgmWanted = localStorage.getItem('xiangBgm') !== 'off';
  function refreshBgmButton() {
    if (!bgmToggle || !bgm) return;
    const on = !bgm.paused && bgmWanted;
    bgmToggle.textContent = on ? '🎵 音乐开' : '🔇 音乐关';
    bgmToggle.setAttribute('aria-pressed', String(on));
    bgmToggle.classList.toggle('is-on', on);
  }
  function tryPlayBgm() {
    if (!bgm || !bgmWanted) { refreshBgmButton(); return; }
    bgm.volume = 0.35;
    const p = bgm.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
    refreshBgmButton();
  }
  if (bgm && bgmToggle) {
    bgm.volume = 0.35;
    bgm.addEventListener('play', refreshBgmButton);
    bgm.addEventListener('pause', refreshBgmButton);
    bgmToggle.addEventListener('click', event => {
      event.stopPropagation();
      bgmWanted = !bgmWanted || bgm.paused;
      localStorage.setItem('xiangBgm', bgmWanted ? 'on' : 'off');
      if (bgmWanted) tryPlayBgm();
      else bgm.pause();
      refreshBgmButton();
    });
    // 首次交互即开声（按钮点击不重复触发）
    const kickoff = event => {
      if (event && event.target && event.target.closest && event.target.closest('#bgmToggle')) return;
      if (bgmWanted && bgm.paused) tryPlayBgm();
    };
    ['pointerdown', 'keydown', 'touchstart'].forEach(type => window.addEventListener(type, kickoff, { once: false, passive: true }));
    refreshBgmButton();
  }

  syncCookingUI();
  updatePlayer();
  updateNearby();
})();
