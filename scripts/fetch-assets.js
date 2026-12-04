// Downloads the user's public Dropbox APK during the Render build and extracts only the browser client.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const shareUrl = "https://www.dropbox.com/scl/fi/gqbhzdjmd3skz214ptq8d/PVTK_Offline.apk?rlkey=3zcbdx2s9h3nvhrp5jzy5fbyu&dl=1";
const apkPath = "/tmp/PVTK_Offline.apk";

async function main() {
  console.log("Downloading PVTK APK from the user's Dropbox share...");
  const response = await fetch(shareUrl, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Dropbox download failed: HTTP ${response.status}`);
  }
  const type = response.headers.get("content-type") || "";
  if (type.includes("text/html")) {
    throw new Error("Dropbox returned an HTML page instead of the APK file.");
  }
  const file = fs.createWriteStream(apkPath);
  await new Promise((resolve, reject) => {
    response.body.pipeTo(new WritableStream({
      write(chunk) { return new Promise((res, rej) => file.write(Buffer.from(chunk), err => err ? rej(err) : res())); },
      close() { file.end(resolve); },
      abort(err) { file.destroy(err); reject(err); }
    })).catch(reject);
  });
  const stat = fs.statSync(apkPath);
  if (stat.size < 300_000_000) {
    throw new Error(`Downloaded APK is unexpectedly small: ${stat.size} bytes`);
  }
  console.log(`Downloaded ${stat.size} bytes. Verifying archive...`);
  const test = spawnSync("unzip", ["-tq", apkPath], { stdio: "inherit" });
  if (test.status !== 0) throw new Error("APK ZIP integrity check failed.");
  fs.mkdirSync("assets", { recursive: true });
  const extract = spawnSync("unzip", ["-oq", apkPath, "assets/www/*", "-d", "."], { stdio: "inherit" });
  if (extract.status !== 0) throw new Error("Could not extract assets/www from APK.");
  if (!fs.existsSync("assets/www/client/standalone.html")) {
    throw new Error("Expected browser client assets/www/client/standalone.html were not found.");
  }

  // Inspect native gemstone enhancement UI and handlers before applying the cap patch.
  {
    const root = "assets/www";
    const files = [];
    const walk = dir => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = require("node:path").join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (/\.js$/i.test(ent.name)) files.push(p);
      }
    };
    walk(root);
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const matches = [];
      const patterns = file.endsWith("0032.js")
        ? [/attachDone/g, /attachPower/g, /attachValue/g, /attachNum/g, /attachMax/g, /attachCount/g]
        : [/Khảm nam bảo thạch/g, /Khảm nam nhanh đến 20 viên/g, /Khảm nam/g, /镶嵌/g, /宝石/g, /20 viên/g];
      for (const pattern of patterns) {
        let match, count = 0;
        while ((match = pattern.exec(src)) && count++ < 25) {
          const at = match.index;
          matches.push({term:pattern.source,at,text:src.slice(Math.max(0,at-450),Math.min(src.length,at+850))});
        }
      }
      if (matches.length) console.log("PVTK_GEM_SCAN", JSON.stringify({file,matches}));
    }
  }

  // Install the item-grant UI and local persistence bridge into the original client.
  const offlinePath = "assets/www/web/offline.js";
  let offlineSource = fs.readFileSync(offlinePath, "utf8");
  const itemGrantPatch = `
    // Add real catalog items to the first free bag slot and retain grants per local character.
    const installItemGrant = () => {
      if (document.getElementById("pvtk-item-grant-open")) return;
      const body = document.getElementById("panel-body");
      if (!body) return;
      const openButton = document.createElement("button");
      openButton.id = "pvtk-item-grant-open";
      openButton.type = "button";
      openButton.textContent = "Thêm item";
      const anchor = document.getElementById("home-features-open");
      body.insertBefore(openButton, anchor || null);
      const dialog = document.createElement("dialog");
      dialog.id = "pvtk-item-grant-dialog";
      dialog.style.cssText = "width:min(92vw,520px);max-height:82vh;overflow:auto;background:#171b25;color:#f5e8cf;border:1px solid #b38b52;border-radius:12px;padding:18px;z-index:2147483647";
      dialog.innerHTML = '<h3 style="margin:0 0 12px">Thêm item vào túi đồ</h3><input id="pvtk-item-search" type="search" placeholder="Tìm theo tên hoặc ID" style="width:100%;box-sizing:border-box;padding:10px;margin-bottom:8px"><select id="pvtk-item-select" size="9" style="width:100%;background:#242a36;color:#fff;padding:8px"></select><p id="pvtk-item-info" style="font-size:13px;line-height:1.5"></p><div style="display:flex;gap:8px;justify-content:flex-end"><button id="pvtk-item-cancel" type="button">Đóng</button><button id="pvtk-item-confirm" type="button">Thêm vào túi</button></div>';
      document.body.append(dialog);
      const search = dialog.querySelector("#pvtk-item-search");
      const select = dialog.querySelector("#pvtk-item-select");
      const info = dialog.querySelector("#pvtk-item-info");
      let catalog = [];
      let selected = null;
      const playerNow = () => World.myPlayer;
      const storageKey = player => "pvtk-item-grants:v1:" + (new URLSearchParams(location.search).get("save") || "offline") + ":" + String(player.id);
      const readGrants = player => { try { const value=JSON.parse(localStorage.getItem(storageKey(player))||"[]"); return Array.isArray(value)?value:[]; } catch { return []; } };
      const writeGrants = (player, grants) => { try { localStorage.setItem(storageKey(player),JSON.stringify(grants)); } catch(error) { console.error("Không lưu được danh sách item đã thêm",error); } };
      const makeItem = record => {
        const ItemClass = req(32).default;
        const template = Object.assign(new ItemClass(), record);
        // clone(true) copies runtime fields too; initialize them before cloning so
        // durability is not overwritten with undefined and equipment remains usable.
        template.quantity = 1;
        template.totalQuantity = 1;
        template.durability = Number(record.durMax) || 1;
        template.slotPos = -1;
        template.status = 0;
        return template.clone(true);
      };
      const addOne = (player, record) => {
        const bag=player?.bag;
        if(!bag || !record) return -1;
        const item=makeItem(record);
        const stack=Number(record.stackNum)||1;
        item.stackNum=1; item.quantity=1;
        const result=bag.addItem_2(item,1);
        item.stackNum=stack;
        if(result>=0) { item.quantity=1; player.updateAndRefreshIcon?.(); }
        return result;
      };
      const restoreGrants = player => {
        if(!player?.id || !player.bag || !catalog.length) return;
        const grants=readGrants(player);
        for(const grant of grants) {
          const record=catalog.find(x=>Number(x.id)===Number(grant.id));
          if(!record) continue;
          const target=Math.max(0,Math.min(999,(Number(grant.baseline)||0)+(Number(grant.quantity)||1)));
          const present=player.bag.getItemNumByID(Number(grant.id))||0;
          // Repair items granted by the previous build, whose durability was
          // cleared by clone() without runtime fields.
          for(const existing of Object.values(player.bag.store||{})) {
            if(existing && Number(existing.id)===Number(grant.id) && !(Number(existing.durability)>0)) {
              existing.durability=Number(existing.durMax)||1;
            }
          }
          for(let n=present;n<target;n++) {
            const result=addOne(player,record);
            if(result<0) break;
          }
        }
      };
      const renderOptions = () => {
        const query=search.value.trim().toLocaleLowerCase();
        const matches=catalog.filter(x=>!query || String(x.name||"").toLocaleLowerCase().includes(query) || String(x.id).includes(query)).slice(0,300);
        select.replaceChildren();
        for(const record of matches) {
          const option=document.createElement("option");
          option.value=String(record.id);
          option.textContent=(record.name||"Item không tên")+" · ID "+record.id+" · loại "+record.type;
          select.append(option);
        }
        selected=matches[0]||null;
        if(selected) select.value=String(selected.id);
        info.textContent=selected ? "ID "+selected.id+" · Loại "+selected.type+" · Phẩm chất "+(selected.grade??"—")+" · Xếp chồng "+(selected.stackNum??1) : "Không tìm thấy vật phẩm.";
      };
      const choose = () => {
        selected=catalog.find(x=>String(x.id)===select.value)||null;
        info.textContent=selected ? "ID "+selected.id+" · Loại "+selected.type+" · Phẩm chất "+(selected.grade??"—")+" · Xếp chồng "+(selected.stackNum??1) : "Chọn một vật phẩm.";
      };
      fetch("../data/official-v305.json").then(r=>{if(!r.ok)throw new Error("HTTP "+r.status);return r.json();}).then(data=>{
        catalog=Array.isArray(data.items)?data.items.filter(x=>Number.isFinite(Number(x.id))&&x.name):[];
        renderOptions();
        restoreGrants(playerNow());
      }).catch(error=>{info.textContent="Không tải được danh mục vật phẩm: "+error.message;});
      search.addEventListener("input",renderOptions);
      select.addEventListener("change",choose);
      openButton.addEventListener("click",()=>{closePanel();if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");});
      dialog.querySelector("#pvtk-item-cancel").addEventListener("click",()=>dialog.close());
      dialog.querySelector("#pvtk-item-confirm").addEventListener("click",()=>{
        if(!selected){info.textContent="Hãy chọn vật phẩm.";return;}
        try {
          const grantApi=window.__worldolStandalone;
          if(grantApi && typeof grantApi.grantItem==="function") {
            const activePlayer=playerNow();
            if(!activePlayer?.id) throw Error("Không xác định được nhân vật đang mở trong game. Hãy vào trong nhân vật rồi thử lại.");
            const granted=grantApi.grantItem(selected.id, activePlayer.id);
            info.textContent="Đã thêm "+selected.name+" vào hành trang nhân vật ID "+granted.roleId+" (ô "+(granted.slot+1)+"). Đã lưu vào save game. Hãy tải lại trang game để giao diện túi đồ đồng bộ.";
            return;
          }
        } catch(error) {
          info.textContent=error.message || "Không thể thêm vật phẩm.";
          return;
        }
        const player=playerNow();
        if(!player?.id || !player.bag){info.textContent="Bạn cần đăng nhập nhân vật trước.";return;}
        const free=player.bag.nextFreePosForType(req(33).default.TYPE_BAG_POS);
        if(free<0){info.textContent="Túi đồ đã đầy, không thể thêm item.";return;}
        const grants=readGrants(player);
        let old=grants.find(x=>Number(x.id)===Number(selected.id));
        const baseline=old ? Number(old.baseline)||0 : (player.bag.getItemNumByID(Number(selected.id))||0);
        const result=addOne(player,selected);
        if(result===-4 || result<0){info.textContent="Túi đồ đã đầy hoặc vị trí không hợp lệ. Không có vật phẩm nào bị ghi đè.";return;}
        if(old)old.quantity=(Number(old.quantity)||1)+1;else grants.push({id:Number(selected.id),quantity:1,baseline});
        writeGrants(player,grants);
        info.textContent="Đã thêm "+selected.name+" vào ô trống số "+(result+1)+". Dữ liệu đã lưu trên trình duyệt.";
        player.updateAndRefreshIcon?.();
      });
      window.__pvtkRestoreItemGrants=restoreGrants;
      window.__pvtkItemCatalogReady=()=>catalog.length>0;
    };
    installItemGrant();
    const originalProcessWorldWithGrants = Handler.processDataBlockFlagMsg;
    Handler.processDataBlockFlagMsg = function(...args) {
      const result = originalProcessWorldWithGrants.apply(this,args);
      const player = World.myPlayer;
      if(player?.bag) {
        player.updateAndRefreshIcon();
        window.__pvtkRestoreItemGrants?.(player);
      }
      return result;
    };
  `;
  if (!offlineSource.includes("installItemGrant")) {
    const hook = "    window.installNativePetShop(req);";
    if (!offlineSource.includes(hook)) throw new Error("Could not locate offline item-grant install hook.");
    offlineSource = offlineSource.replace(hook, hook + "\n" + itemGrantPatch);
    fs.writeFileSync(offlinePath, offlineSource);
  }

  // Bridge the item-grant dialog to the same Worldol inventory used by equip().
  const grantWorldolPath = "assets/www/client/worldol-standalone.js";
  if (fs.existsSync(grantWorldolPath)) {
    let worldolSource = fs.readFileSync(grantWorldolPath, "utf8");
    // Raise the existing 30-socket offline equipment upgrade to 100.
    // Keep legacy saved instances (socketCapacity: 30) valid; equipment without
    // the socketCapacity marker remains governed by its original template.
    const oldGemCapacity = `  function gemCapacity(template, instance) {
    const count = instance?.socketCapacity;
    if (count === void 0) return template?.attachCount || 0;
    if (count !== 30 || template?.attachCount === void 0) throw Error("Số lỗ đá quý đơn cơ không hợp lệ.");
    return Math.max(count, template.attachCount);
  }`;
    const newGemCapacity = `  function gemCapacity(template, instance) {
    const count = instance?.socketCapacity;
    if (count === void 0) return template?.attachCount || 0;
    if (count !== 30 && count !== 100 || template?.attachCount === void 0) throw Error("Số lỗ đá quý đơn cơ không hợp lệ.");
    return Math.max(100, count, template.attachCount);
  }`;
    if (worldolSource.includes(oldGemCapacity)) {
      worldolSource = worldolSource.replace(oldGemCapacity, newGemCapacity);
    } else if (!worldolSource.includes(newGemCapacity)) {
      throw Error("Không tìm thấy đúng hàm gemCapacity; dừng build để tránh sửa nhầm.");
    }
    const oldGemValue = `      value += gem.powerValue1 * row.quantity;
    }
    if (count > gemCapacity(template, instance) || value > 32767) throw Error("Số đá quý vượt giới hạn trang bị.");`;
    const newGemValue = `      value = Math.min(32767, value + gem.powerValue1 * row.quantity);
    }
    if (count > gemCapacity(template, instance)) throw Error("Số đá quý vượt giới hạn trang bị.");`;
    if (worldolSource.includes(oldGemValue)) {
      worldolSource = worldolSource.replace(oldGemValue, newGemValue);
    } else if (!worldolSource.includes(newGemValue)) {
      throw Error("Không tìm thấy đúng phép cộng thuộc tính đá quý; dừng build để tránh sửa nhầm.");
    }
    const roleHook = "            context.role = role;";
    if (!worldolSource.includes("window.__worldolActiveRoleId = role.id;")) {
      if (!worldolSource.includes(roleHook)) throw new Error("Could not locate active role binding.");
      worldolSource = worldolSource.replace(roleHook, roleHook + "\n            window.__worldolActiveRoleId = role.id;");
    }
    const apiHook = "    get store() {";
    const grantApi = [
      "    grantItem(itemId, activeRoleId) {",
      "      if (!store) throw Error('Kho lưu game chưa sẵn sàng, hãy chờ vào nhân vật.');",
      "      const roleId = activeRoleId;",
      "      if (roleId === undefined || roleId === null || !Number.isSafeInteger(Number(roleId))) throw Error('Không nhận được ID của nhân vật đang mở trong game.');",
      "      const role = store.data.characters.find(entry => String(entry.id) === String(roleId));",
      "      if (!role) throw Error('Không tìm thấy nhân vật ID ' + roleId + ' trong dữ liệu lưu.');",
      "      const id = Number(itemId);",
      "      if (!Number.isSafeInteger(id) || id <= 0) throw Error('ID vật phẩm không hợp lệ.');",
      "      const definition = equipment.get(id);",
      "      if (!definition) throw Error('Vật phẩm ID ' + id + ' không có định nghĩa trang bị trong dữ liệu game; chưa thêm để tránh tạo item không thể sử dụng.');",
      "      const inventory = Array.isArray(role.inventory) ? role.inventory : [];",
      "      const slot = firstFree(role);",
      "      if (slot === void 0) throw Error('Hành trang đã đầy, không thể thêm vật phẩm.');",
      "      const before = structuredClone(inventory);",
      "      try {",
      "        const instance = ensurePetEquipment({ itemId: id, slot, quantity: 1 }, definition);",
      "        role.inventory = inventory.concat(instance);",
      "        store.save();",
      "        return { roleId: role.id, itemId: id, slot, name: definition.name || '' };",
      "      } catch (error) { role.inventory = before; throw error; }",
      "    },"
    ].join("\n") + "\n";
    if (!worldolSource.includes("grantItem(itemId)")) {
      if (!worldolSource.includes(apiHook)) throw new Error("Could not locate Worldol public API insertion point.");
      worldolSource = worldolSource.replace(apiHook, grantApi + apiHook);
      fs.writeFileSync(grantWorldolPath, worldolSource);
    }
  } else {
    throw new Error("Expected worldol-standalone.js was not found for inventory bridge.");
  }

  // Temporary source inspection: locate the real offline menu and inventory handlers.
  const root = "assets/www";
  const terms = /inventory|backpack|bag|item|goods|prop|offline|addItem|addGoods|背包|物品|道具|仓库|添加|离线/gi;
  const found = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = require("node:path").join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (/\.js$/i.test(ent.name)) {
        const st = fs.statSync(full);
        if (st.size > 20_000_000) continue;
        const src = fs.readFileSync(full, "utf8");
        const hits = [...src.matchAll(terms)].slice(0, 80).map(m => m[0].toLowerCase());
        if (hits.length) found.push({ full, hits: [...new Set(hits)].slice(0, 18), size: st.size });
      }
    }
  }
  walk(root);
  found.sort((a,b) => b.hits.length-a.hits.length);
  const inspectFiles = [
    "assets/www/web/offline.js",
    "assets/www/analysis/modules/0010.js",
    "assets/www/analysis/modules/0018.js",
    "assets/www/analysis/modules/0019.js",
    "assets/www/analysis/modules/0033.js",
    "assets/www/analysis/modules/0005.js",
    "assets/www/analysis/modules/0067.js",
    "assets/www/analysis/modules/1168.js"
  ];
  for (const file of inspectFiles) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    const re = /背包|物品|道具|仓库|添加|addItem|addGoods|addProp|goods|bag|inventory|offline/gi;
    const snippets = [];
    for (const m of src.matchAll(re)) {
      const start = Math.max(0, m.index - 260);
      const end = Math.min(src.length, m.index + 520);
      snippets.push({ term: m[0], at: m.index, text: src.slice(start, end) });
      if (snippets.length >= 24) break;
    }
    console.log("PVTK_SOURCE_CONTEXT", file, JSON.stringify(snippets));
  }
  // Locate the real bag model methods and item catalog sources before patching.
  const methodPatterns = [
    /addItem_2/g,
    /addItem\s*=\s*function/g,
    /getEmpty\w*/g,
    /getItemNumByID/g,
    /bagTypeArray/g,
    /ItemConfig|GoodsConfig|ItemData|GoodsData/g
  ];
  const methodHits = [];
  for (const entry of found) {
    const src = fs.readFileSync(entry.full, "utf8");
    for (const re of methodPatterns) {
      for (const m of src.matchAll(re)) {
        methodHits.push({ file: entry.full, term: m[0], at: m.index,
          text: src.slice(Math.max(0, m.index - 500), Math.min(src.length, m.index + 1100)) });
        if (methodHits.length >= 45) break;
      }
      if (methodHits.length >= 45) break;
    }
    if (methodHits.length >= 45) break;
  }
  const bagFiles = ["assets/www/analysis/modules/0033.js","assets/www/analysis/modules/0005.js"];
  for (const file of bagFiles) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    const patterns = /addItem_2|setItem\s*=|getItem\s*=|BAG_START|BagSize|class Bag|function Bag|BAG_FULL|bagFull/gi;
    const hits = [];
    for (const m of src.matchAll(patterns)) {
      hits.push({ term: m[0], at: m.index, text: src.slice(Math.max(0,m.index-650),Math.min(src.length,m.index+1800)) });
      if (hits.length >= 18) break;
    }
    console.log("PVTK_BAG_CLASS_CONTEXT", file, JSON.stringify(hits));
  }
  const grantPath = "assets/www/data/manual-item-grants.json";
  if (fs.existsSync(grantPath)) console.log("PVTK_MANUAL_GRANTS", fs.readFileSync(grantPath,"utf8").slice(0,12000));
  console.log("PVTK_BAG_METHOD_CONTEXT", JSON.stringify(methodHits));
  const dataFiles = [];
  function walkData(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = require("node:path").join(dir, ent.name);
      if (ent.isDirectory()) walkData(full);
      else if (/\.(json|csv|xml|txt)$/i.test(ent.name) && /item|goods|prop|bag|config|table/i.test(full)) {
        dataFiles.push({ file: full, size: fs.statSync(full).size });
      }
    }
  }
  walkData(root);
  console.log("PVTK_ITEM_DATA_FILES", JSON.stringify(dataFiles.slice(0, 100)));
  console.log("PVTK_INSPECT_JS_CANDIDATES", JSON.stringify(found.slice(0, 35)));

  // Focused inspection: offline menu injection points, local persistence, bag slots and item factories.
  const focused = [
    ["assets/www/web/offline.js", /Chức năng offline|Toàn bộ tính năng game|localStorage|indexedDB|save|load|menu|offline|function install|addEventListener/gi, 900, 1800, 45],
    ["assets/www/analysis/modules/0033.js", /nextFreePos|countFreePos|isValidBagPos|BAG_START|bagEnd|getClone|isValidPos|addItem_3/gi, 450, 1100, 40],
    ["assets/www/analysis/modules/0010.js", /fromBytes|ItemData|ItemConfig|itemData|itemConfig|new Item|ITEM_TYPE/gi, 500, 1300, 40],
    ["assets/www/analysis/modules/0018.js", /fromBytes|ItemData|ItemConfig|itemData|itemConfig|ITEM_TYPE/gi, 500, 1300, 30]
  ];
  for (const [file, re, before, after, max] of focused) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8"), hits = [];
    for (const m of src.matchAll(re)) {
      hits.push({term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-before),Math.min(src.length,m.index+after))});
      if (hits.length >= max) break;
    }
    console.log("PVTK_FOCUSED_CONTEXT", file, JSON.stringify(hits));
  }
  // Enumerate likely item/config resources even when their filenames are hashed.
  const resourceFiles=[];
  function walkResources(dir) {
    for (const ent of fs.readdirSync(dir,{withFileTypes:true})) {
      const full=require("node:path").join(dir,ent.name);
      if(ent.isDirectory()) walkResources(full);
      else if(/\.(json|bin|dat|db|txt|xml)$/i.test(ent.name)) resourceFiles.push({file:full,size:fs.statSync(full).size});
    }
  }
  walkResources("assets/www/data");
  console.log("PVTK_ALL_DATA_RESOURCES",JSON.stringify(resourceFiles.slice(0,300)));


  // Inspect item master-data and exact menu/persistence implementations.
  for (const file of ["assets/www/data/official-v305.json","assets/www/data/drop-catalog.json","assets/www/data/offline-update.json","assets/www/data/native-decoder-index.json","assets/www/data/recorded-startup.json","assets/www/data/content-library.json"]) {
    if (!fs.existsSync(file)) continue;
    const src=fs.readFileSync(file,"utf8");
    let parsed=null; try { parsed=JSON.parse(src); } catch {}
    const summary=parsed&&typeof parsed==="object" ? {type:Array.isArray(parsed)?"array":"object",keys:Object.keys(parsed).slice(0,80),sample:Array.isArray(parsed)?parsed.slice(0,2):Object.fromEntries(Object.entries(parsed).slice(0,8))} : {prefix:src.slice(0,5000)};
    console.log("PVTK_CATALOG_SCHEMA",file,JSON.stringify(summary).slice(0,14000));
  }
  const allJs=[];
  function walkJs(dir){for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const full=require("node:path").join(dir,ent.name);if(ent.isDirectory())walkJs(full);else if(/\.js$/i.test(ent.name)&&fs.statSync(full).size<20000000)allJs.push(full);}}
  walkJs("assets/www");
  const menuHits=[],persistHits=[];
  for(const file of allJs){const src=fs.readFileSync(file,"utf8");
    for(const re of [/Chức năng offline/g,/Toàn bộ tính năng game/g,/localStorage|indexedDB|saveToLocal|offlineSave|saveData|loadData/gi]){
      for(const m of src.matchAll(re)){const target=re.source.includes("Chức")||re.source.includes("Toàn")?menuHits:persistHits;target.push({file,term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-700),Math.min(src.length,m.index+1500))});if(menuHits.length+persistHits.length>100)break;}
    }
  }
  console.log("PVTK_MENU_STRING_HITS",JSON.stringify(menuHits.slice(0,35)));
  console.log("PVTK_PERSISTENCE_HITS",JSON.stringify(persistHits.slice(0,50)));


  // Focus item master data and native menu/save hooks without dumping unrelated world data.
  for (const file of ["assets/www/data/official-v305.json","assets/www/data/content-library.json","assets/www/data/native-commerce.json","assets/www/data/manual-item-grants.json"]) {
    if (!fs.existsSync(file)) continue;
    const raw=fs.readFileSync(file,"utf8"); let obj=null; try{obj=JSON.parse(raw)}catch{}
    const item=obj?.items ?? obj?.catalog ?? obj?.itemCatalog ?? obj?.goods ?? null;
    const summary=item==null ? {keys:obj&&Object.keys(obj),prefix:raw.slice(0,1200)} :
      {type:Array.isArray(item)?"array":typeof item,count:Array.isArray(item)?item.length:Object.keys(item).length,sample:Array.isArray(item)?item.slice(0,8):Object.fromEntries(Object.entries(item).slice(0,8))};
    console.log("PVTK_ITEM_MASTER",file,JSON.stringify(summary).slice(0,18000));
  }
  for (const file of ["assets/www/web/home-features.js","assets/www/web/native-features.js","assets/www/web/phone-menu.js"]) {
    if (!fs.existsSync(file)) continue;
    const src=fs.readFileSync(file,"utf8"), hits=[];
    const re=/offlineNativeFeatures|openMenu|Toàn bộ tính năng game|Chức năng offline|localStorage|save|load|new Item|fromBytes|addItem_2/gi;
    for(const m of src.matchAll(re)){hits.push({term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-1000),Math.min(src.length,m.index+1800))});if(hits.length>=30)break;}
    console.log("PVTK_FEATURE_HOOKS",file,JSON.stringify(hits));
  }


  // Precise integration points: menu source buttons, loader order, Item constructor aliases.
  for (const file of ["assets/www/web/native-features.js","assets/www/web/home-features.js","assets/www/client/standalone.html","assets/www/analysis/modules/0018.js","assets/www/analysis/modules/0010.js","assets/www/analysis/modules/0033.js"]) {
    if (!fs.existsSync(file)) continue;
    const src=fs.readFileSync(file,"utf8");
    const patterns=file.endsWith("native-features.js") ? [/for\(const source of document\.querySelectorAll\('#panel-body button'\)\)/g,/function openMenu\(\)/g,/function attach\(/g,/window\.offlineNativeFeatures/g] :
      file.endsWith("home-features.js") ? [/Toàn bộ tính năng game/g,/panel-body/g,/window\.offlineHomeFeatures/g] :
      file.endsWith("standalone.html") ? [/<script[^>]+src=/gi,/offlineInstall/g,/home-features/g,/native-features/g] :
      [/fromBytes\s*=\s*function/g,/fromBytes/g,/function Item/g,/ItemData/g,/require\(/g,/addItem_2/g];
    const hits=[];
    for(const re of patterns)for(const m of src.matchAll(re)){hits.push({term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-1800),Math.min(src.length,m.index+3000))});if(hits.length>=12)break;}
    console.log("PVTK_INTEGRATION_POINT",file,JSON.stringify(hits).slice(0,26000));
  }
  const master=JSON.parse(fs.readFileSync("assets/www/data/official-v305.json","utf8"));
  const counts={};for(const item of master.items||[]){counts[item.type]=(counts[item.type]||0)+1;}
  console.log("PVTK_ITEM_TYPE_COUNTS",JSON.stringify(counts));


  for (const [file, ranges] of [
    ["assets/www/analysis/modules/0018.js", [[0,9000],[42000,52000]]],
    ["assets/www/analysis/modules/0033.js", [[0,5000]]],
    ["assets/www/web/offline.js", [[1800,5200],[12500,18000]]],
    ["assets/www/web/home-features.js", [[16000,21000]]]
  ]) {
    if(!fs.existsSync(file))continue;const src=fs.readFileSync(file,"utf8");
    for(const [a,b] of ranges)console.log("PVTK_SOURCE_RANGE",file,a,src.slice(a,b));
  }
  for(const file of fs.readdirSync("assets/www/analysis/modules").filter(x=>x.endsWith(".js"))){
    const src=fs.readFileSync("assets/www/analysis/modules/"+file,"utf8");
    if(/fromBytes\s*=\s*function/.test(src)&&/(stackNum|bagIcon|durMax|isStackable)/.test(src)){
      const hits=[];for(const re of [/fromBytes\s*=\s*function/g,/isStackable\s*=\s*function/g,/clone\s*=\s*function/g])for(const m of src.matchAll(re)){hits.push({term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-500),Math.min(src.length,m.index+1400))});if(hits.length>8)break;}
      console.log("PVTK_ITEM_CLASS_CANDIDATE",file,JSON.stringify(hits).slice(0,10000));
    }
  }


  // Focused Item constructor, factory, catalog and save-route diagnostics.
  for (const file of ["assets/www/analysis/modules/0032.js","assets/www/analysis/modules/0033.js","assets/www/web/offline.js","assets/www/web/home-features.js"]) {
    if (!fs.existsSync(file)) continue;
    const src=fs.readFileSync(file,"utf8");
    const ranges=file.endsWith("0032.js")?[[0,5200],[9000,16500],[22000,27000]]:
      file.endsWith("0033.js")?[[0,3500],[8000,12000]]:
      file.endsWith("offline.js")?[[0,9000],[22000,29000]]:
      [[0,2600],[src.length-4500,src.length]];
    for(const [a,b] of ranges)console.log("PVTK_DEEP_RANGE",file,a,src.slice(a,b));
  }
  // Emit short chunks so Render's log truncation cannot hide the native item implementation.
  for (const [file, max] of [["assets/www/analysis/modules/0032.js", 30000], ["assets/www/analysis/modules/0033.js", 16000], ["assets/www/web/offline.js", 30000]]) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    const marks = file.endsWith("0032.js") ? [0, 3000, 6000, 9000, 12000, 15000, 18000, 21000, 24000, 27000] : file.endsWith("0033.js") ? [0, 2500, 5000, 7500, 10000, 12500, 15000] : [0, 3000, 6000, 9000, 12000, 15000, 18000, 21000, 24000, 27000];
    for (const at of marks) if (at < Math.min(src.length, max)) console.log("PVTK_CHUNK", file, at, src.slice(at, Math.min(at + 850, src.length)));
  }
  // Focused method excerpts: real item creation, bag insertion, and save transport.
  for (const [file, patterns] of [
    ["assets/www/analysis/modules/0032.js", [/function Item/g,/fromBytes\s*=\s*function/g,/fromBytesAtts1/g,/fromBytesAtts2/g,/clone\s*=\s*function/g,/isStackable\s*=\s*function/g]],
    ["assets/www/analysis/modules/0033.js", [/addItem_1\s*=\s*function/g,/addItem_2\s*=\s*function/g,/addItem_3\s*=\s*function/g,/nextFreePos\s*=\s*function/g,/findFreePos\s*=\s*function/g]],
    ["assets/www/web/offline.js", [/function save/g,/saveGame/g,/localStorage/g,/api\/save/g,/bag\.store/g,/setItem\(/g,/offlineSave/g]]
  ]) {
    if (!fs.existsSync(file)) continue; const src=fs.readFileSync(file,"utf8");
    for(const re of patterns){const ms=[...src.matchAll(re)].slice(0,4);for(const m of ms)console.log("PVTK_METHOD",file,re.source,m.index,src.slice(Math.max(0,m.index-220),Math.min(src.length,m.index+620)));}
  }
  for (const [file, points] of [["assets/www/analysis/modules/0032.js",[12938,13197,42230,53902]],["assets/www/analysis/modules/0033.js",[10159,10287,10408,13368,14372]],["assets/www/web/offline.js",[0,24000,27000,28000]]]) {
    if(!fs.existsSync(file))continue;const src=fs.readFileSync(file,"utf8");
    for(const at of points)console.log("PVTK_EXCERPT "+file+" "+at+" "+JSON.stringify(src.slice(Math.max(0,at-120),Math.min(src.length,at+850))));
  }
  for (const [file, points] of [["assets/www/analysis/modules/0032.js",[0,2500,3500,39000,41000,43000,45000,52000,55000]],["assets/www/analysis/modules/0033.js",[9500,10800,11500,12600]],["assets/www/web/offline.js",[25500,26500,29000,31000,33000,35000]]]) {
    if(!fs.existsSync(file))continue;const src=fs.readFileSync(file,"utf8");for(const at of points)console.log("PVTK_FOLLOW "+file+" "+at+" "+JSON.stringify(src.slice(Math.max(0,at-100),Math.min(src.length,at+950))));
  }
  const masterDeep=JSON.parse(fs.readFileSync("assets/www/data/official-v305.json","utf8"));
  console.log("PVTK_ITEM_SAMPLE",JSON.stringify((masterDeep.items||[]).slice(0,12)));
  console.log("PVTK_ITEM_TYPES_SAMPLE",JSON.stringify(Object.fromEntries([...new Set((masterDeep.items||[]).map(x=>x.type))].slice(0,12).map(type=>[type,(masterDeep.items||[]).filter(x=>x.type===type).slice(0,2)]))).slice(0,10000));
  const serverFiles=[];
  for(const file of fs.readdirSync(".")){if(/\.js$/.test(file)||/\.json$/.test(file))serverFiles.push(file);}
  console.log("PVTK_SERVER_ROOT_FILES",JSON.stringify(serverFiles));


  // Targeted follow-up: item base-data copier, bag slot selection and browser script bootstrap.
  for (const [file, pats] of [
    ["assets/www/analysis/modules/0032.js", [/setItemDataTo/g,/setVarItemDataTo/g,/isStackable/g,/fromBytes\s*=\s*function/g,/e\.prototype\.setItem/g]],
    ["assets/www/analysis/modules/0033.js", [/nextFreePos\s*=\s*function/g,/nextFreePosForType\s*=\s*function/g,/findFreePos\s*=\s*function/g,/isValidPos\s*=\s*function/g,/BAG_START/g]],
    ["assets/www/client/standalone.html", [/offline\.js/g,/home-features\.js/g,/native-features\.js/g,/<script/g]],
    ["assets/www/web/offline.js", [/window\.offlineInstall/g,/offlineHomeFeatures/g,/offlineNativeFeatures/g,/processDataBlockFlagMsg/g,/processWorld/g]]
  ]) {
    if (!fs.existsSync(file)) continue;
    const src=fs.readFileSync(file,"utf8");
    for (const re of pats) {
      const ms=[...src.matchAll(re)].slice(0,3);
      for(const m of ms) console.log("PVTK_TARGET",file,re.source,m.index,JSON.stringify(src.slice(Math.max(0,m.index-350),Math.min(src.length,m.index+1700))));
    }
  }
  const mod32=fs.readFileSync("assets/www/analysis/modules/0032.js","utf8");
  for(const term of ["setItemDataTo","setVarItemDataTo"]) { const at=mod32.indexOf(term); if(at>=0) console.log("PVTK_ITEM_COPIER",term,at,JSON.stringify(mod32.slice(at-180,at+5200))); }
  const bag=fs.readFileSync("assets/www/analysis/modules/0033.js","utf8");
  for(const term of ["nextFreePos = function","nextFreePosForType = function","findFreePos = function"]) { const at=bag.indexOf(term); if(at>=0) console.log("PVTK_BAG_SLOT",term,at,JSON.stringify(bag.slice(at-180,at+2600))); }


  // Diagnose the exact equip warning and compare the affected master-data records.
  const equipTerms = ["Hãy chọn trang bị trong hành trang", "选择背包中的装备", "choose equipment in bag"];
  for (const file of allJs) {
    const src=fs.readFileSync(file,"utf8");
    for (const term of equipTerms) {
      const at=src.indexOf(term);
      if(at>=0) console.log("PVTK_EQUIP_WARNING_SOURCE",file,term,JSON.stringify(src.slice(Math.max(0,at-2600),Math.min(src.length,at+3200))));
    }
  }
  const swordMatches=(masterDeep.items||[]).filter(x=>String(x.name||"").includes("剑") && /血月|血月剑|血月/.test(String(x.name||"")));
  const nameMatches=(masterDeep.items||[]).filter(x=>String(x.name||"").includes("血月"));
  console.log("PVTK_BLOODMOON_ITEMS",JSON.stringify(nameMatches.slice(0,30)).slice(0,12000));
  const equipMethods=[];
  for(const file of allJs) {
    const src=fs.readFileSync(file,"utf8");
    for(const term of ["equipItemForPos","equipItem = function","isValidEquipRequire","getEquipPosByType"]) {
      let at=src.indexOf(term);
      if(at>=0) equipMethods.push({file,term,at,text:src.slice(Math.max(0,at-500),Math.min(src.length,at+2400))});
    }
  }
  console.log("PVTK_EQUIP_METHODS",JSON.stringify(equipMethods.slice(0,18)).slice(0,18000));


  const bagSource=fs.readFileSync("assets/www/analysis/modules/0033.js","utf8");
  console.log("PVTK_ADD_ITEM_CORE",JSON.stringify(bagSource.slice(9700,12100)));
  for(const term of ["getItem = function","getItemByID = function","swapItem = function","addItem_2 = function","addItem_3 = function"]) {
    const at=bagSource.indexOf(term);
    if(at>=0) console.log("PVTK_BAG_EXACT",term,JSON.stringify(bagSource.slice(Math.max(0,at-250),Math.min(bagSource.length,at+2200))));
  }
  const itemSource=fs.readFileSync("assets/www/analysis/modules/0032.js","utf8");
  for(const term of ["getItemClass = function","isEquipClass = function","isCanEquip = function"]) {
    const at=itemSource.indexOf(term);
    if(at>=0) console.log("PVTK_ITEM_EQUIP_CHECK",term,JSON.stringify(itemSource.slice(Math.max(0,at-250),Math.min(itemSource.length,at+2500))));
  }


  // Trace the alternate worldol inventory model and its local save/load boundary.
  const worldolPath = "assets/www/client/worldol-standalone.js";
  if (fs.existsSync(worldolPath)) {
    const src = fs.readFileSync(worldolPath, "utf8");
    const probes = [
      ["equip", /function equip\(p, slot, dest = -1\)/g, 1200, 3000, 2],
      ["firstFree", /function firstFree\(/g, 500, 1400, 3],
      ["inventory persistence", /localStorage|savePlayer|saveState|loadState|serialize|deserialize|JSON\.stringify\(.*inventory/gi, 500, 1200, 18],
      ["inventory construction", /inventory\s*[:=]\s*(?:\[|structuredClone|Array\.from)|\.inventory\s*=|inventory\.push\(/g, 600, 1500, 20],
      ["bag capacity", /function bagCapacity\(|function itemWithAffixes\(/g, 400, 1300, 5]
    ];
    for (const [name,re,before,after,max] of probes) {
      const hits=[];
      for (const m of src.matchAll(re)) {
        hits.push({at:m.index,text:src.slice(Math.max(0,m.index-before),Math.min(src.length,m.index+after))});
        if(hits.length>=max)break;
      }
      console.log("PVTK_WORLDOL_TRACE",name,JSON.stringify(hits));
    }
  } else console.log("PVTK_WORLDOL_TRACE missing");


  if (fs.existsSync(worldolPath)) {
    const src=fs.readFileSync(worldolPath,"utf8");
    for(const [label,re,before,after,max] of [
      ["SaveStore usage",/new SaveStore|SaveStore\(/g,700,1600,12],
      ["worldol globals",/window\.[A-Za-z_$][\w$]*\s*=|globalThis\.[A-Za-z_$][\w$]*\s*=/g,300,800,30],
      ["store role access",/\.characters\.find\(|\.characters\[|\.save\(\)/g,250,700,20],
      ["inventory slot helper",/function firstFree|function bagCapacity|function ensurePetEquipment/g,250,900,10],
      ["command equip wiring",/equip\(p,|case ["']equip|type:\s*["']equip|\.equip\(/g,450,1100,15]
    ]){
      const out=[];for(const m of src.matchAll(re)){out.push({at:m.index,text:src.slice(Math.max(0,m.index-before),Math.min(src.length,m.index+after))});if(out.length>=max)break;}
      console.log("PVTK_WORLDOL_API",label,JSON.stringify(out));
    }
  }


  if (fs.existsSync(worldolPath)) {
    const src=fs.readFileSync(worldolPath,"utf8");
    for(const [label,re,before,after,max] of [
      ["bootFromStore",/async function bootFromStore|function bootFromStore/g,500,5000,2],
      ["active role selection",/lastRoleId|activeRole|currentRole|selectedRole|roleId\s*=|context\.role|context\.player/g,450,1300,24],
      ["socket role binding",/new FakeWebSocket|FakeWebSocket|context\s*=\s*\{|role\s*:\s*p/g,300,1100,18],
      ["public API tail",/window\.__worldolStandalone\s*=\s*\{/g,100,5000,1]
    ]){
      const out=[];for(const m of src.matchAll(re)){out.push({at:m.index,text:src.slice(Math.max(0,m.index-before),Math.min(src.length,m.index+after))});if(out.length>=max)break;}
      console.log("PVTK_ACTIVE_ROLE_TRACE",label,JSON.stringify(out));
    }
  }

  if (fs.existsSync(worldolPath)) {
    const src=fs.readFileSync(worldolPath,"utf8");
    for(const [label,re,before,after,max] of [
      ["FakeWebSocket class",/class FakeWebSocket|function FakeWebSocket|var FakeWebSocket|FakeWebSocket\s*=/g,500,4500,8],
      ["context role writes",/context\.role\s*=|\.role\s*=\s*store\.data\.characters|role:\s*store\.data\.characters/g,450,1800,12],
      ["role lookup during login",/lastRoleId|store\.roles\(|\.account\(/g,350,1300,20],
      ["active context registry",/contexts\s*=|sessions\s*=|clients\s*=|new Map\(\)|context\s*=\s*\{/g,350,1400,20]
    ]){
      const hits=[];for(const m of src.matchAll(re)){hits.push({at:m.index,text:src.slice(Math.max(0,m.index-before),Math.min(src.length,m.index+after))});if(hits.length>=max)break;}
      console.log("PVTK_SESSION_DISCOVERY",label,JSON.stringify(hits));
    }
  }


  // Inspect only the native gem UI, item model, and inlay response handler.
  {
    const report = [];
    const wanted = [
      "assets/www/analysis/modules/0462.js",
      "assets/www/analysis/modules/0460.js",
      "assets/www/analysis/modules/0005.js",
      "assets/www/analysis/modules/0032.js",
      "assets/www/analysis/modules/0033.js"
    ];
    const terms = ["attachCount", "attachDone", "BAG_ENCHASE", "doWorldAttach", "STR_ATTACH", "镶嵌", "宝石", "快速"];
    for (const file of wanted) {
      if (!fs.existsSync(file)) continue;
      const src = fs.readFileSync(file, "utf8");
      for (const term of terms) {
        let at = -1, count = 0;
        while ((at = src.indexOf(term, at + 1)) >= 0 && count++ < 80) {
          report.push({file,term,at,context:src.slice(Math.max(0,at-1000),Math.min(src.length,at+2200))});
        }
      }
    }
    fs.writeFileSync("assets/www/client/gem-diagnostic.json", JSON.stringify(report));
    console.log("PVTK_GEM_TARGET_COUNT", report.length);
    for (const hit of report) console.log("PVTK_GEM_TARGET", JSON.stringify(hit));
  }

  // Focused trace of the offline packet dispatcher and native quick-inlay controls.
  {
    const world = fs.readFileSync("assets/www/client/worldol-standalone.js", "utf8");
    const probes = [
      ["packet dispatcher", /handleFrame\s*\(data3\)/g, 800, 10000, 2],
      ["inlay protocol names", /BAG_ENCHASE|PLAYERBAG_ENCHASE|ENCHASE|attachDone|attachCount/gi, 500, 1000, 30],
      ["packet type branches", /type\s*===?\s*\d+|case\s+\d+\s*:/g, 180, 380, 35]
    ];
    for (const [label,re,before,after,max] of probes) {
      const hits=[];
      for (const m of world.matchAll(re)) {
        hits.push({at:m.index,text:world.slice(Math.max(0,m.index-before),Math.min(world.length,m.index+after))});
        if(hits.length>=max)break;
      }
      console.log("PVTK_GEM_SERVER_TRACE",label,JSON.stringify(hits));
    }
    for (const file of ["assets/www/analysis/modules/0462.js","assets/www/analysis/modules/0460.js"]) {
      if(!fs.existsSync(file))continue;
      const src=fs.readFileSync(file,"utf8"), hits=[];
      const re=/20|quick|Quick|attach|Attach|镶嵌|快速/gi;
      for(const m of src.matchAll(re)){
        const context=src.slice(Math.max(0,m.index-420),Math.min(src.length,m.index+850));
        if(/attach|镶嵌|quick|快速/i.test(context))hits.push({term:m[0],at:m.index,text:context});
        if(hits.length>=45)break;
      }
      console.log("PVTK_GEM_QUICK_UI",file,JSON.stringify(hits));
    }
  }

  // Focused trace of the offline packet simulator for gemstone inlay.
  {
    const file = "assets/www/client/worldol-standalone.js";
    if (fs.existsSync(file)) {
      const source = fs.readFileSync(file, "utf8");
      const probes = [
        ["gem protocol terms", /BAG_ENCHASE|PLAYERBAG_ENCHASE|ENCHASE|attachCount|attachDone|镶嵌|宝石/gi, 700, 1500, 35],
        ["packet dispatch", /handleFrame\s*\(|unframe\s*\(|switch\s*\(\s*type\s*\)|type\s*===\s*\d+/g, 500, 1800, 20],
        ["writer and reader", /class Reader|class Writer|writeByte|readByte|writeShort|readShort|writeInt|readInt/g, 300, 900, 20]
      ];
      for (const [label, re, before, after, max] of probes) {
        const hits = [];
        for (const m of source.matchAll(re)) {
          hits.push({at:m.index, term:m[0], context:source.slice(Math.max(0,m.index-before),Math.min(source.length,m.index+after))});
          if (hits.length >= max) break;
        }
        console.log("PVTK_GEM_SERVER_TRACE", label, JSON.stringify(hits));
      }
    }
  }
  // Locate quick-inlay limits in the original UI controller and compiled client bundle.
  for (const file of ["assets/www/analysis/modules/0462.js","assets/www/client/js/ce/ce0fb4950ced12180e3c7ec03a6c4f99.js"]) {
    if (!fs.existsSync(file)) continue;
    const source = fs.readFileSync(file, "utf8");
    const hits = [];
    const re = /quick.{0,80}attach|attach.{0,100}quick|20.{0,30}(?:gem|stone|宝石|颗)|(?:gem|stone|宝石|颗).{0,30}20|STR_ATTACH/gi;
    for (const m of source.matchAll(re)) {
      hits.push({at:m.index, term:m[0], context:source.slice(Math.max(0,m.index-500),Math.min(source.length,m.index+1200))});
      if(hits.length>=35) break;
    }
    console.log("PVTK_GEM_QUICK_TRACE", file, JSON.stringify(hits));
  }

  // Resolve native inlay command IDs and the client request/response wire layout.
  for (const file of ["assets/www/analysis/modules/0005.js","assets/www/analysis/modules/0462.js","assets/www/client/js/ce/ce0fb4950ced12180e3c7ec03a6c4f99.js"]) {
    if (!fs.existsSync(file)) continue;
    const src = fs.readFileSync(file, "utf8");
    const hits = [];
    const re = /BAG_ENCHASE|PLAYERBAG_ENCHASE|CG_PLAYER_BAG|CG_ATTACH|doWorldAttachItemAction|createPlayerBagMessage/gi;
    for (const m of src.matchAll(re)) {
      hits.push({term:m[0],at:m.index,text:src.slice(Math.max(0,m.index-1800),Math.min(src.length,m.index+2800))});
      if (hits.length >= 55) break;
    }
    console.log("PVTK_GEM_PROTOCOL_MAP",file,JSON.stringify(hits));
  }

  // Find the exact enum declarations and message serializer implementation.
  {
    const files = allJs.filter(file => /\.js$/i.test(file));
    const terms = ["BAG_ENCHASE","PLAYERBAG_ENCHASE","CG_ACTOR_PLAYERBAG","createPlayerBagMessage"];
    for (const term of terms) {
      const hits=[];
      for (const file of files) {
        const src=fs.readFileSync(file,"utf8");
        let at=-1,count=0;
        while((at=src.indexOf(term,at+1))>=0 && count++<15) {
          hits.push({file,at,text:src.slice(Math.max(0,at-900),Math.min(src.length,at+1500))});
          if(hits.length>=30)break;
        }
        if(hits.length>=30)break;
      }
      console.log("PVTK_GEM_ENUM_SCAN",term,JSON.stringify(hits));
    }
    const world=fs.readFileSync("assets/www/client/worldol-standalone.js","utf8");
    for(const term of ["class FakeWebSocket","handleFrame(data3)","function unframe","function frame"]) {
      const at=world.indexOf(term);
      if(at>=0) console.log("PVTK_OFFLINE_HANDLER_EXACT",term,world.slice(Math.max(0,at-1200),Math.min(world.length,at+9500)));
    }
  }

  // Search every extracted JavaScript asset (not only the analysis module list) for protocol enum definitions.
  {
    const roots=["assets/www/analysis","assets/www/client/js","assets/www"];
    const files=[];
    function walk(dir){
      if(!fs.existsSync(dir))return;
      for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
        const p=path.join(dir,ent.name);
        if(ent.isDirectory())walk(p);
        else if(/\.js$/i.test(ent.name))files.push(p);
      }
    }
    for(const root of roots)walk(root);
    const terms=["BAG_ENCHASE","PLAYERBAG_ENCHASE","CG_ACTOR_PLAYERBAG","createPlayerBagMessage"];
    for(const term of terms){
      const hits=[];
      for(const file of [...new Set(files)]){
        const src=fs.readFileSync(file,"utf8");
        let at=-1,count=0;
        while((at=src.indexOf(term,at+1))>=0 && count++<20){
          hits.push({file,at,text:src.slice(Math.max(0,at-1200),Math.min(src.length,at+2200))});
          if(hits.length>=40)break;
        }
        if(hits.length>=40)break;
      }
      console.log("PVTK_GEM_ENUM_ALL_ASSETS",term,JSON.stringify(hits));
    }
    console.log("PVTK_GEM_ENUM_FILE_COUNT",files.length);
  }

  fs.unlinkSync(apkPath);
  console.log("PVTK browser client assets are ready.");
}
main().catch(err => { console.error(err); process.exit(1); });
