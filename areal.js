const nomesIndicadores = {
    N_INDIVIDUOS: 'População residente',
    N_EDIFICIOS_CLASSICOS: 'Edifícios clássicos',
    N_AGREGADOS_DOMESTICOS_PRIVADOS: 'Agregados domésticos',
    N_INDIVIDUOS_0_14: 'População dos 0 aos 14 anos',
    N_INDIVIDUOS_65_OU_MAIS: 'População com 65 ou mais anos'
};

const $ = id => document.getElementById(id);
const fmt = n => n.toLocaleString('pt-PT', { maximumFractionDigits: 1 });
const textoOpcao = select => select.options[select.selectedIndex].textContent;
const circulo = (coords, metros) =>
    turf.circle(coords, metros / 1000, { steps: 16, units: 'kilometers' });

function calcularAtributo(bgri, area, campo) {
    const [minX, minY, maxX, maxY] = turf.bbox(area);
    let total = 0;

    for (const feature of bgri.features) {
        try {
            const [x0, y0, x1, y1] = turf.bbox(feature);
            if (x1 < minX || x0 > maxX || y1 < minY || y0 > maxY) continue;

            const intersecao = turf.intersect(feature, area);
            const areaCelula = turf.area(feature);
            const valor = Number(feature.properties[campo]);
            if (intersecao && areaCelula && Number.isFinite(valor)) {
                total += valor * turf.area(intersecao) / areaCelula;
            }
        } catch (erro) {
            console.warn('Subsecção BGRI ignorada:', erro);
        }
    }
    return total;
}

function criarPopup(nome, atributo, total) {
    const conteudo = document.createElement('div');
    conteudo.innerHTML = '<strong></strong><p></p>';
    conteudo.firstChild.textContent = nome;
    conteudo.lastChild.textContent = `Resultado: ${fmt(total)} - ${atributo}`;
    return conteudo;
}

function inicializarAreal(bgri, map) {
    const [categoria, raio, atributo, estado, resultado] =
        ['categoria', 'raio', 'atributo', 'estado', 'resultado'].map($);
    const form = $('analise-form');
    const botao = form.querySelector('button[type="submit"]');

    const temValor = (feature, campo) => {
        const v = feature.properties[campo];
        return v != null && v !== '' && Number.isFinite(Number(v));
    };
    Object.keys(bgri.features[0]?.properties || {})
        .filter(campo => campo.startsWith('N_') && bgri.features.some(f => temValor(f, campo)))
        .forEach(campo => atributo.add(
            new Option(nomesIndicadores[campo] || campo, campo, false, campo === 'N_INDIVIDUOS')
        ));

    const ficheiros = {};
    const [camadaPontos, bufferDissolvido, bufferIndividual] =
        [1, 2, 3].map(() => L.layerGroup().addTo(map));
    let pontosAtuais = [];
    let analiseConcluida = false;

    const invalidarAnalise = () => {
        analiseConcluida = false;
        map.closePopup();
        bufferDissolvido.clearLayers();
        bufferIndividual.clearLayers();
        resultado.textContent = 'Resultado:';
    };

    categoria.addEventListener('change', async () => {
        const chave = categoria.value;
        const nomeCategoria = textoOpcao(categoria);

        invalidarAnalise();
        estado.textContent = 'A carregar os pontos…';
        [camadaPontos, bufferDissolvido, bufferIndividual].forEach(g => g.clearLayers());

        try {
            if (!ficheiros[chave]) {
                const resposta = await fetch(`https://raw.githubusercontent.com/jdsm3011-alt/dados_websig/main/${chave}.geojson`);
                if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
                ficheiros[chave] = await resposta.json();
            }

            pontosAtuais = ficheiros[chave].features.filter(f => f.geometry?.type === 'Point');

            const camada = L.geoJSON(pontosAtuais, {
                pointToLayer: (_, latlng) => L.circleMarker(latlng, {
                    pane: 'pontosPane',
                    radius: 5, color: '#333', weight: 1, fillColor: '#e74c3c', fillOpacity: 1
                }),
                onEachFeature: (ponto, marcador) => {
                    const nomePonto = ponto.properties.nome
                        || ponto.properties.name
                        || ponto.properties.NAME
                        || `${nomeCategoria} (OpenStreetMap)`;

                    marcador.on('click', () => {
                        if (!analiseConcluida) {
                            marcador.bindPopup(nomePonto).openPopup();
                            return;
                        }

                        const area = circulo(ponto.geometry.coordinates, Number(raio.value));
                        bufferIndividual.clearLayers();
                        L.geoJSON(area, {
                            pane: 'bufferIndividualPane',
                            interactive: false,
                            style: { color: '#e76f21', fillOpacity: 0.12, weight: 2 }
                        }).addTo(bufferIndividual);

                        marcador.bindPopup(criarPopup(
                            nomePonto,
                            textoOpcao(atributo),
                            calcularAtributo(bgri, area, atributo.value)
                        )).openPopup();
                    });
                }
            }).addTo(camadaPontos);

            if (pontosAtuais.length) map.fitBounds(camada.getBounds(), { padding: [20, 20], maxZoom: 15 });
            estado.textContent = `${pontosAtuais.length} pontos de ${nomeCategoria} no mapa.`;
        } catch (erro) {
            pontosAtuais = [];
            estado.textContent = 'Não foi possível carregar esta categoria. Verifique a ligação ou o ficheiro no repositório.';
            console.error('Falha ao carregar equipamentos', erro);
        }
    });

    raio.addEventListener('input', () => {
        invalidarAnalise();
        if (pontosAtuais.length) estado.textContent = 'Configuração alterada. Clique em Analisar para atualizar os resultados.';
    });

    atributo.addEventListener('change', () => {
        invalidarAnalise();
        if (pontosAtuais.length) estado.textContent = 'Configuração alterada. Clique em Analisar para atualizar os resultados.';
    });

    form.addEventListener('submit', async evento => {
        evento.preventDefault();
        if (!pontosAtuais.length) return;

        botao.disabled = true;
        estado.textContent = 'A calcular a área de influência…';
        await new Promise(resolve => setTimeout(resolve, 0));

        try {
            const area = pontosAtuais
                .map(p => circulo(p.geometry.coordinates, Number(raio.value)))
                .reduce((a, b) => turf.union(a, b));
            const total = calcularAtributo(bgri, area, atributo.value);

            bufferIndividual.clearLayers();
            bufferDissolvido.clearLayers();
            const camada = L.geoJSON(area, {
                pane: 'bufferDissolvidoPane',
                interactive: false,
                style: { color: '#1d5b50', fillColor: '#55a889', fillOpacity: 0.3, weight: 2 }
            }).addTo(bufferDissolvido);

            resultado.textContent = `Resultado: ${fmt(total)} - ${textoOpcao(atributo)}`;
            map.fitBounds(camada.getBounds(), { padding: [20, 20], maxZoom: 15 });
            analiseConcluida = true;
        } catch (erro) {
            estado.textContent = 'Não foi possível concluir a análise. Tente uma categoria com menos pontos.';
            console.error('Falha na análise areal', erro);
        } finally {
            botao.disabled = false;
        }
    });

    const criarPanes = () => {
        const configuracoes = {
            pontosPane: 650,
            bufferIndividualPane: 550,
            bufferDissolvidoPane: 500
        };

        Object.entries(configuracoes).forEach(([nome, zIndex]) => {
            if (!map.getPane(nome)) {
                map.createPane(nome);
            }
            map.getPane(nome).style.zIndex = String(zIndex);
            map.getPane(nome).style.pointerEvents = nome === 'pontosPane' ? 'auto' : 'none';
        });
    };

    criarPanes();
}
