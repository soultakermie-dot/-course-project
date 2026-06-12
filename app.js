// ==========================================
// МА   ТЕМАТИЧНА МОДЕЛЬ
// ==========================================
// Змінні рішення:
//   yij ∈ {0,1} — чи активована категорія j у банку i
//   xij ≥ 0    — сума витрат категорії j, сплачена карткою банку i
//
// Обмеження:
//   ∑j yij ≤ mi          (ліміт активацій банку i)
//   ∑i xij ≤ Sj          (витрати через банки не перевищують загальних витрат Sj)
//   xij ≤ Sj * yij       (витрати лише по активованих категоріях)
//   ∑j rij*xij ≤ Ci      (місячний ліміт кешбеку банку i)
//
// Цільова функція:
//   F = ∑i min(∑j rij*xij, Ci) → max
//
// Примітка щодо реалізації: xij ∈ {0, Sj} — кожна категорія оплачується
// однією карткою банку з найвищою ставкою (спрощення, визнане у ТЗ).

// ==========================================
// 1. ГЕНЕРАТОР ЗАДАЧ
// ==========================================
class TaskGenerator {
    static generate(numCategories, numBanks = 10, options = {}) {
        const {
            minSpending = 1000,
            maxSpending = 20000,
            minRate = 0.01,
            maxRate = 0.20,
            minActivationLimit = 1,
            maxActivationLimit = null,
            // ВИПРАВЛЕННЯ: Ci генерується відносно очікуваного максимального кешбеку банку
            // (сума rij*Sj по топ-mi категоріях), щоб уникнути вироджених задач:
            // factor < 1 → ліміт активно обмежує; factor > 1 → ліміт рідко спрацьовує.
            // Діапазон [0.4, 1.2] гарантує змістовні обмеження у всіх тестових задачах.
            cashbackLimitFactor = [0.4, 1.2],
            categoryAvailability = 0.6
        } = options;

        const effMaxActivation = maxActivationLimit ?? Math.max(2, Math.floor(numCategories / 2));

        // Категорії з загальними витратами Sj
        const categories = Array.from({ length: numCategories }, (_, j) => ({
            id: j,
            spending: Math.floor(Math.random() * (maxSpending - minSpending + 1)) + minSpending
        }));

        // Банки з Ki, mi, Ci, rij
        const banks = Array.from({ length: numBanks }, (_, i) => {
            let availableCategories = categories
                .map((_, j) => j)
                .filter(() => Math.random() < categoryAvailability);

            if (availableCategories.length === 0)
                availableCategories.push(Math.floor(Math.random() * numCategories));

            const maxAct = Math.min(effMaxActivation, availableCategories.length);
            const activationLimit = Math.floor(Math.random() * (maxAct - minActivationLimit + 1)) + minActivationLimit;

            const rates = {};
            availableCategories.forEach(j => {
                rates[j] = parseFloat((Math.random() * (maxRate - minRate) + minRate).toFixed(2));
            });

            // ВИПРАВЛЕННЯ: Ci відносно очікуваного максимального кешбеку цього банку.
            // Беремо суму rij*Sj по топ-mi категоріях (найвигідніших), це і є теоретичний макс.
            const profitsSorted = availableCategories
                .map(j => categories[j].spending * rates[j])
                .sort((a, b) => b - a);
            const expectedMaxCashback = profitsSorted
                .slice(0, activationLimit)
                .reduce((s, p) => s + p, 0);
            const [factorMin, factorMax] = cashbackLimitFactor;
            const factor = factorMin + Math.random() * (factorMax - factorMin);
            // Мінімум 50 грн, щоб уникнути нульових Ci на дуже малих задачах
            const cashbackLimit = Math.max(50, Math.round(expectedMaxCashback * factor));

            return { id: i, availableCategories, activationLimit, cashbackLimit, rates };
        });

        return { categories, banks, numBanks, numCategories };
    }
}

// ==========================================
// 2. ЦІЛЬОВА ФУНКЦІЯ (ПРАВИЛЬНА)
// ==========================================
// solution.yij: масив [numBanks][numCategories] — 0/1, чи активована категорія j у банку i
// solution.xij: масив [numBanks][numCategories] — скільки витрат категорії j сплачено через банк i
//
// Але для генетичного алгоритму ми передаємо лише yij (які категорії активовані),
// а xij обчислюємо оптимально: для кожної категорії j весь Sj направляємо
// до банку з найвищою ставкою rij серед тих, що активували j (жадібний розподіл витрат)

function computeOptimalSpending(task, activatedPerBank) {
    // activatedPerBank: Map<bankIdx, Set<catIdx>> або масив масивів
    const numCats = task.numCategories;
    const numBanks = task.numBanks;

    // xij[i][j] = скільки витрат категорії j іде через банк i
    const xij = Array.from({ length: numBanks }, () => new Array(numCats).fill(0));

    // Для кожної категорії j — визначаємо оптимальний розподіл:
    // Витрати Sj направляємо до банку з максимальним rij серед активованих.
    // Якщо декілька банків активували j — жадібно: все до найвигіднішого (повний кешбек),
    // якщо його ліміт вичерпується — залишок до наступного тощо.
    // Проте для спрощення (відповідно до прикладів у ТЗ): кожна категорія оплачується
    // лише однією карткою банку, тобто xij ∈ {0, Sj}.

    for (let j = 0; j < numCats; j++) {
        const Sj = task.categories[j].spending;
        // Знаходимо банки, що активували цю категорію, і вибираємо кращий за ставкою
        let bestBank = -1, bestRate = -1;
        for (let i = 0; i < numBanks; i++) {
            const activated = activatedPerBank[i];
            if (activated.includes(j)) {
                const rate = task.banks[i].rates[j] ?? 0;
                if (rate > bestRate) { bestRate = rate; bestBank = i; }
            }
        }
        if (bestBank >= 0) {
            xij[bestBank][j] = Sj;
        }
    }
    return xij;
}

function calculateFitness(task, activatedPerBank) {
    // activatedPerBank: масив масивів — activatedPerBank[i] = [j1, j2, ...]
    const xij = computeOptimalSpending(task, activatedPerBank);
    let totalCashback = 0;
    for (let i = 0; i < task.numBanks; i++) {
        const bank = task.banks[i];
        let bankCashback = 0;
        for (let j = 0; j < task.numCategories; j++) {
            const rate = bank.rates[j] ?? 0;
            bankCashback += xij[i][j] * rate;
        }
        // Місячний ліміт Ci
        totalCashback += Math.min(bankCashback, bank.cashbackLimit);
    }
    return totalCashback;
}

// ==========================================
// 3. ЖАДІБНИЙ АЛГОРИТМ
// ==========================================
function greedyAlgorithm(task) {
    const startTime = performance.now();

    // Для кожного банку: обираємо mi найвигідніших категорій з Ki
    // Вигода = rij * Sj (повна витрата через цей банк)
    // Але рахуємо правильно: після розподілу витрати оптимально

    // Крок 1: для кожної пари (банк, категорія) оцінюємо потенційний прибуток
    // Крок 2: жадібно активуємо категорії, найкращу пару спочатку
    // (глобальний жадібний — щоб уникнути конфліктів між банками за Sj)

    const activated = task.banks.map(() => []);
    const activatedSet = task.banks.map(() => new Set());

    // Всі кандидати: {bankIdx, catIdx, profit}
    const candidates = [];
    for (let i = 0; i < task.numBanks; i++) {
        const bank = task.banks[i];
        for (const j of bank.availableCategories) {
            candidates.push({
                bankIdx: i,
                catIdx: j,
                profit: task.categories[j].spending * bank.rates[j]
            });
        }
    }
    candidates.sort((a, b) => b.profit - a.profit);

    for (const { bankIdx, catIdx, profit } of candidates) {
        const bank = task.banks[bankIdx];
        if (activated[bankIdx].length >= bank.activationLimit) continue;
        if (activatedSet[bankIdx].has(catIdx)) continue;
        activated[bankIdx].push(catIdx);
        activatedSet[bankIdx].add(catIdx);
    }

    const fitness = calculateFitness(task, activated);
    const xij = computeOptimalSpending(task, activated);
    const endTime = performance.now();

    return { fitness, timeMs: endTime - startTime, activated, xij };
}

// ==========================================
// 4. ГЕНЕТИЧНИЙ АЛГОРИТМ
// ==========================================
// Хромосома: для кожного банку i — масив активованих категорій (підмножина Ki, розмір 0..mi)
// Декодування: хромосома вже є готовим списком активованих категорій
// Схрещування: одноточкове (точка розрізу по банках)
// Мутація: swap / add / remove однієї категорії (рівноімовірно)
// Відбір: турнірний

function encodeChromosome(task) {
    // ВИПРАВЛЕННЯ: хромосома ініціалізується з ВИПАДКОВОЮ кількістю активацій від 0 до mi,
    // а не завжди рівно mi. Це запобігає передчасній збіжності ГА: початкова популяція
    // різноманітна і досліджує весь простір рішень, а не стартує з уже "максимально
    // укомплектованих" особин, які одразу ведуть алгоритм до одного локального оптимуму.
    return task.banks.map(bank => {
        const shuffled = [...bank.availableCategories].sort(() => Math.random() - 0.5);
        // Випадковий розмір підмножини від 0 до activationLimit
        const size = Math.floor(Math.random() * (bank.activationLimit + 1));
        return shuffled.slice(0, size);
    });
}

function decodeChromosome(chromosome) {
    // chromosome[i] — масив активованих категорій для банку i (вже готовий)
    return chromosome;
}

function crossover(parent1, parent2) {
    // Одноточкове схрещування по банках
    const n = parent1.length;
    const point = Math.floor(Math.random() * n);
    const child1 = [...parent1.slice(0, point), ...parent2.slice(point)];
    const child2 = [...parent2.slice(0, point), ...parent1.slice(point)];
    return [child1, child2];
}

function mutate(chromosome, task, mutationRate = 0.1) {
    return chromosome.map((bankActivated, i) => {
        if (Math.random() > mutationRate) return bankActivated;
        const bank = task.banks[i];
        const newActivated = [...bankActivated];
        const notActivated = bank.availableCategories.filter(j => !newActivated.includes(j));

        // ВИПРАВЛЕННЯ: мутація може замінити (swap), додати або видалити категорію.
        // Це підтримує різноманітність кількості активованих категорій у популяції —
        // узгоджено з виправленням encodeChromosome, де початкові особини теж мають
        // різну кількість активацій від 0 до mi.
        const canAdd    = newActivated.length < bank.activationLimit && notActivated.length > 0;
        const canRemove = newActivated.length > 0;
        const canSwap   = newActivated.length > 0 && notActivated.length > 0
                          && bank.availableCategories.length > bank.activationLimit;

        const ops = [];
        if (canSwap)   ops.push('swap');
        if (canAdd)    ops.push('add');
        if (canRemove) ops.push('remove');
        if (ops.length === 0) return newActivated;

        const op = ops[Math.floor(Math.random() * ops.length)];
        if (op === 'swap') {
            const removeIdx = Math.floor(Math.random() * newActivated.length);
            const addIdx    = Math.floor(Math.random() * notActivated.length);
            newActivated[removeIdx] = notActivated[addIdx];
        } else if (op === 'add') {
            const addIdx = Math.floor(Math.random() * notActivated.length);
            newActivated.push(notActivated[addIdx]);
        } else { // remove
            const removeIdx = Math.floor(Math.random() * newActivated.length);
            newActivated.splice(removeIdx, 1);
        }
        return newActivated;
    });
}

function tournamentSelect(population, fitnesses, tournamentSize = 3) {
    let bestIdx = -1, bestFit = -Infinity;
    for (let k = 0; k < tournamentSize; k++) {
        const idx = Math.floor(Math.random() * population.length);
        if (fitnesses[idx] > bestFit) { bestFit = fitnesses[idx]; bestIdx = idx; }
    }
    return population[bestIdx];
}

function geneticAlgorithm(task, params = {}) {
    const startTime = performance.now();
    const {
        populationSize = 50,
        generations = 100,
        mutationRate = 0.15,
        elitismCount = 2,
        tournamentSize = 3,
        crossoverRate = 0.8
    } = params;

    // Ініціалізація популяції
    let population = Array.from({ length: populationSize }, () => encodeChromosome(task));
    let fitnesses = population.map(ch => calculateFitness(task, decodeChromosome(ch)));

    let globalBestFitness = Math.max(...fitnesses);
    let globalBestSolution = population[fitnesses.indexOf(globalBestFitness)];
    let history = [];

    for (let gen = 0; gen < generations; gen++) {
        // Сортуємо за спаданням для елітизму
        const sorted = fitnesses
            .map((f, i) => ({ f, i }))
            .sort((a, b) => b.f - a.f);

        const newPopulation = [];

        // Елітизм — переносимо найкращих без змін
        for (let e = 0; e < elitismCount; e++) {
            newPopulation.push(population[sorted[e].i]);
        }

        // Заповнюємо решту нащадками
        while (newPopulation.length < populationSize) {
            const parent1 = tournamentSelect(population, fitnesses, tournamentSize);
            const parent2 = tournamentSelect(population, fitnesses, tournamentSize);

            let [child1, child2] = Math.random() < crossoverRate
                ? crossover(parent1, parent2)
                : [parent1, parent2];

            child1 = mutate(child1, task, mutationRate);
            child2 = mutate(child2, task, mutationRate);

            newPopulation.push(child1);
            if (newPopulation.length < populationSize) newPopulation.push(child2);
        }

        population = newPopulation;
        fitnesses = population.map(ch => calculateFitness(task, decodeChromosome(ch)));

        const iterBest = Math.max(...fitnesses);
        if (iterBest > globalBestFitness) {
            globalBestFitness = iterBest;
            globalBestSolution = population[fitnesses.indexOf(iterBest)];
        }
        history.push(globalBestFitness);
    }

    const bestActivated = decodeChromosome(globalBestSolution);
    const bestXij = computeOptimalSpending(task, bestActivated);
    const endTime = performance.now();

    return {
        fitness: globalBestFitness,
        timeMs: endTime - startTime,
        activated: bestActivated,
        xij: bestXij,
        history
    };
}

// ==========================================
// 5. ВВЕДЕННЯ ЗАДАЧІ ВРУЧНУ (вимога 4.1)
// ==========================================
let manualTask = null;

function buildManualTaskFromUI() {
    const numCats = parseInt(document.getElementById('manualNumCats').value);
    const numBanks = parseInt(document.getElementById('manualNumBanks').value);

    const categories = [];
    for (let j = 0; j < numCats; j++) {
        const spending = parseFloat(document.getElementById(`spending_${j}`).value);
        if (isNaN(spending) || spending <= 0)
            throw new Error(`Некоректні витрати для категорії ${j + 1}`);
        categories.push({ id: j, spending });
    }

    const banks = [];
    for (let i = 0; i < numBanks; i++) {
        const activationLimit = parseInt(document.getElementById(`bank_actlimit_${i}`).value);
        const cashbackLimit = parseFloat(document.getElementById(`bank_cashlimit_${i}`).value);
        if (isNaN(activationLimit) || activationLimit < 1)
            throw new Error(`Некоректний ліміт активацій для банку ${i + 1}`);
        if (isNaN(cashbackLimit) || cashbackLimit <= 0)
            throw new Error(`Некоректний ліміт кешбеку для банку ${i + 1}`);

        const availableCategories = [];
        const rates = {};
        for (let j = 0; j < numCats; j++) {
            const rateVal = parseFloat(document.getElementById(`rate_${i}_${j}`).value);
            if (!isNaN(rateVal) && rateVal > 0) {
                availableCategories.push(j);
                rates[j] = rateVal / 100;
            }
        }
        if (availableCategories.length === 0)
            throw new Error(`Банк ${i + 1}: немає категорій з ненульовою ставкою`);
        if (activationLimit > availableCategories.length)
            throw new Error(`Банк ${i + 1}: ліміт активацій (${activationLimit}) > доступних категорій (${availableCategories.length})`);

        banks.push({ id: i, availableCategories, activationLimit, cashbackLimit, rates });
    }

    return { categories, banks, numBanks, numCategories: numCats };
}

function generateManualInputFields() {
    const numCats = parseInt(document.getElementById('manualNumCats').value);
    const numBanks = parseInt(document.getElementById('manualNumBanks').value);

    if (isNaN(numCats) || numCats < 1 || isNaN(numBanks) || numBanks < 1) {
        alert('Введіть коректну кількість категорій та банків'); return;
    }

    let html = `<h6 class="mt-3">Витрати по категоріях S<sub>j</sub> (грн)</h6><div class="row">`;
    for (let j = 0; j < numCats; j++) {
        html += `<div class="col-sm-4 mb-2">
            <label class="form-label small">Категорія ${j + 1}</label>
            <input type="number" id="spending_${j}" class="form-control form-control-sm" value="5000" min="1">
        </div>`;
    }
    html += `</div><h6 class="mt-3">Параметри банків та ставки r<sub>ij</sub></h6>`;

    for (let i = 0; i < numBanks; i++) {
        html += `<div class="card mb-2">
            <div class="card-header py-1 small fw-bold bg-light">Банк ${i + 1}</div>
            <div class="card-body py-2">
            <div class="row">
                <div class="col-sm-6 mb-2">
                    <label class="form-label small">Ліміт активацій m<sub>${i + 1}</sub></label>
                    <input type="number" id="bank_actlimit_${i}" class="form-control form-control-sm" value="2" min="1">
                </div>
                <div class="col-sm-6 mb-2">
                    <label class="form-label small">Ліміт кешбеку C<sub>${i + 1}</sub> (грн)</label>
                    <input type="number" id="bank_cashlimit_${i}" class="form-control form-control-sm" value="500" min="1">
                </div>
            </div>
            <p class="small text-muted mb-1">Ставки кешбеку r<sub>${i+1}j</sub> (%) — залиште 0, якщо категорія недоступна:</p>
            <div class="row">`;
        for (let j = 0; j < numCats; j++) {
            html += `<div class="col-sm-4 mb-1">
                <label class="form-label small">j=${j + 1} (%)</label>
                <input type="number" id="rate_${i}_${j}" class="form-control form-control-sm" value="0" min="0" max="100" step="0.1">
            </div>`;
        }
        html += `</div></div></div>`;
    }

    document.getElementById('manualInputFields').innerHTML = html;
    document.getElementById('solveManualBtn').style.display = 'block';
}

function solveManualTask() {
    try {
        manualTask = buildManualTaskFromUI();
        log("=== Розв'язання задачі, введеної вручну ===");
        logTask(manualTask);

        const greedyRes = greedyAlgorithm(manualTask);
        const gaRes = geneticAlgorithm(manualTask, {
            populationSize: parseInt(document.getElementById('popSize').value) || 50,
            generations:    parseInt(document.getElementById('generations').value) || 100,
            mutationRate:   parseFloat(document.getElementById('mutRate').value) || 0.15,
            tournamentSize: parseInt(document.getElementById('tournSize').value) || 3
        });

        logResults(manualTask, greedyRes, gaRes);
        renderSpendingTable(manualTask, greedyRes, gaRes);
    } catch (e) {
        log(`<span style="color:#ff6b6b">Помилка: ${e.message}</span>`);
    }
}

// ==========================================
// 6. ЛОГУВАННЯ ТА ВІДОБРАЖЕННЯ
// ==========================================
function log(msg) {
    const box = document.getElementById("consoleOut");
    box.innerHTML += `> ${msg}<br>`;
    box.scrollTop = box.scrollHeight;
}

function logTask(task) {
    log(`Категорій: ${task.numCategories} | Банків: ${task.numBanks}`);
    task.banks.forEach((bank, i) => {
        log(`Банк ${i + 1}: |K${i+1}|=${bank.availableCategories.length}, m=${bank.activationLimit}, C=${bank.cashbackLimit} грн`);
    });
}

function formatActivated(activated, bankIdx) {
    return activated[bankIdx].length > 0
        ? `[${activated[bankIdx].map(j => `j${j + 1}`).join(', ')}]`
        : '—';
}

function logResults(task, greedyRes, gaRes) {
    log(`<span style="color:#79c0ff">── Жадібний алгоритм ──</span>`);
    log(`Кешбек = <b>${greedyRes.fitness.toFixed(2)} грн</b> | Час = ${greedyRes.timeMs.toFixed(4)} мс`);
    task.banks.forEach((bank, i) => {
        const cats = formatActivated(greedyRes.activated, i);
        // рахуємо кешбек банку
        let bc = 0;
        greedyRes.activated[i].forEach(j => {
            bc += greedyRes.xij[i][j] * bank.rates[j];
        });
        bc = Math.min(bc, bank.cashbackLimit);
        log(`  Банк ${i+1}: активовано ${cats} | кешбек=${bc.toFixed(2)} грн (ліміт C=${bank.cashbackLimit})`);
    });

    log(`<span style="color:#ffa657">── Генетичний алгоритм ──</span>`);
    log(`Кешбек = <b>${gaRes.fitness.toFixed(2)} грн</b> | Час = ${gaRes.timeMs.toFixed(4)} мс`);
    task.banks.forEach((bank, i) => {
        const cats = formatActivated(gaRes.activated, i);
        let bc = 0;
        gaRes.activated[i].forEach(j => {
            bc += gaRes.xij[i][j] * bank.rates[j];
        });
        bc = Math.min(bc, bank.cashbackLimit);
        log(`  Банк ${i+1}: активовано ${cats} | кешбек=${bc.toFixed(2)} грн (ліміт C=${bank.cashbackLimit})`);
    });

    const diff = gaRes.fitness - greedyRes.fitness;
    const sign = diff >= 0 ? '+' : '';
    log(`Перевага ГА: <b>${sign}${diff.toFixed(2)} грн</b>`);
    log("─────────────────────────────────────────────");
}

// Таблиця розподілу витрат xij
function renderSpendingTable(task, greedyRes, gaRes) {
    const headers = ['Категорія j', 'S<sub>j</sub> (грн)',
        ...task.banks.map((_, i) => `Жадібний: Банк ${i+1} x<sub>${i+1}j</sub>`),
        ...task.banks.map((_, i) => `ГА: Банк ${i+1} x<sub>${i+1}j</sub>`)
    ];

    const rows = task.categories.map((cat, j) => {
        const row = [`j=${j+1}`, cat.spending];
        task.banks.forEach((_, i) => row.push(greedyRes.xij[i][j]));
        task.banks.forEach((_, i) => row.push(gaRes.xij[i][j]));
        return row;
    });

    // Рядок підсумку кешбеку
    const sumRow = ['<b>Кешбек (грн)</b>', ''];
    task.banks.forEach((bank, i) => {
        let bc = 0;
        task.categories.forEach((_, j) => { bc += greedyRes.xij[i][j] * (bank.rates[j] ?? 0); });
        sumRow.push(`<b>${Math.min(bc, bank.cashbackLimit).toFixed(2)}</b>`);
    });
    task.banks.forEach((bank, i) => {
        let bc = 0;
        task.categories.forEach((_, j) => { bc += gaRes.xij[i][j] * (bank.rates[j] ?? 0); });
        sumRow.push(`<b>${Math.min(bc, bank.cashbackLimit).toFixed(2)}</b>`);
    });
    rows.push(sumRow);

    renderTable(headers, rows);
}

function renderTable(headers, rows) {
    const thead = document.getElementById("tableHeaders");
    const tbody = document.getElementById("tableBody");
    thead.innerHTML = headers.map(h => `<th>${h}</th>`).join('');
    tbody.innerHTML = rows.map(row =>
        `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`
    ).join('');
}

// ==========================================
// 7. ТЕСТОВИЙ ЗАПУСК ТА ЕКСПЕРИМЕНТИ
// ==========================================
function runSingleTask() {
    const numCats  = parseInt(document.getElementById('autoNumCats').value)  || 20;
    const numBanks = parseInt(document.getElementById('autoNumBanks').value) || 3;
    log(`=== Запуск однієї задачі (${numCats} категорій, ${numBanks} банки) ===`);
    const task = TaskGenerator.generate(numCats, numBanks);
    logTask(task);
    const greedyRes = greedyAlgorithm(task);
    const gaRes = geneticAlgorithm(task, {
        populationSize: parseInt(document.getElementById('popSize').value) || 50,
        generations:    parseInt(document.getElementById('generations').value) || 100,
        mutationRate:   parseFloat(document.getElementById('mutRate').value) || 0.15,
        tournamentSize: parseInt(document.getElementById('tournSize').value) || 3
    });
    logResults(task, greedyRes, gaRes);
    renderSpendingTable(task, greedyRes, gaRes);
}

// Експ 1: Збіжність ГА по поколіннях
function runExperiment1() {
    log("=== Експ 1: Збіжність генетичного алгоритму ===");
    const task = TaskGenerator.generate(50, 3);
    logTask(task);
    const result = geneticAlgorithm(task, { populationSize: 50, generations: 100 });
    log(`ГА завершено. Найкраще значення: ${result.fitness.toFixed(2)} грн`);
    renderTable(
        ["Покоління", "Найкраще значення ЦФ (грн)"],
        result.history.map((val, idx) => [idx + 1, val.toFixed(2)])
    );
}

// Експ 2: Вплив параметрів ГА (розмір популяції та кількість поколінь)
function runExperiment2() {
    log("=== Експ 2: Вплив параметрів ГА (populationSize, generations) ===");
    const task = TaskGenerator.generate(40, 3);
    logTask(task);

    const paramsList = [
        { populationSize: 20, generations: 50 },
        { populationSize: 50, generations: 50 },
        { populationSize: 20, generations: 100 },
        { populationSize: 50, generations: 100 },
    ];

    const rows = [];
    for (const p of paramsList) {
        let totalFitness = 0;
        const runs = 5;
        for (let i = 0; i < runs; i++) {
            totalFitness += geneticAlgorithm(task, p).fitness;
        }
        rows.push([p.populationSize, p.generations, (totalFitness / runs).toFixed(2)]);
    }
    log("Експеримент завершено.");
    renderTable(["Розмір популяції", "Поколінь", "Середнє ЦФ (грн)"], rows);
}

// Експ 3: Час від розмірності
function runExperiment3() {
    log("=== Експ 3: Залежність часу від розмірності ===");
    const sizes = [10, 20, 50, 100, 200];
    const rows = [];
    for (const n of sizes) {
        let totalGreedyTime = 0, totalGaTime = 0;
        const runs = 5;
        for (let i = 0; i < runs; i++) {
            const task = TaskGenerator.generate(n, 3, { maxActivationLimit: Math.floor(n / 4) });
            totalGreedyTime += greedyAlgorithm(task).timeMs;
            totalGaTime += geneticAlgorithm(task, { populationSize: 30, generations: 50 }).timeMs;
        }
        rows.push([n, (totalGreedyTime / runs).toFixed(4), (totalGaTime / runs).toFixed(4)]);
        log(`Розмірність ${n} оброблена.`);
    }
    renderTable(["Розмірність (n)", "Час Жадібний (мс)", "Час ГА (мс)"], rows);
}

// Експ 4: Точність від розмірності
function runExperiment4() {
    log("=== Експ 4: Залежність точності від розмірності ===");
    const sizes = [10, 30, 50, 100];
    const rows = [];
    for (const n of sizes) {
        let avgGreedy = 0, avgGa = 0;
        const runs = 5;
        for (let i = 0; i < runs; i++) {
            const task = TaskGenerator.generate(n, 3, { maxActivationLimit: Math.floor(n / 5) });
            avgGreedy += greedyAlgorithm(task).fitness;
            avgGa += geneticAlgorithm(task, { populationSize: 50, generations: 80 }).fitness;
        }
        avgGreedy /= runs; avgGa /= runs;
        const diff = ((avgGa - avgGreedy) / avgGreedy) * 100;
        rows.push([n, avgGreedy.toFixed(2), avgGa.toFixed(2), `${diff >= 0 ? '+' : ''}${diff.toFixed(2)}%`]);
        log(`Розмірність ${n} оброблена.`);
    }
    renderTable(["Розмірність (n)", "ЦФ Жадібний (грн)", "ЦФ ГА (грн)", "Різниця (%)"], rows);
}
