// WAgenda Scheduler for processing the messaging queue

chrome.runtime.onMessage.addListener((request) => {
  if (request.action === "executar_robo") {
    if (!roboTrabalhando) {
      clearTimeout(timerAgrupamento);
      timerAgrupamento = setTimeout(() => processarFila(), 500);
    }
  }
});

function processarFila() {
  if (roboTrabalhando) return;
  roboTrabalhando = true;

  chrome.storage.local.get({ mensagensPendentes: [] }, (result) => {
    const pendentes = [...(result.mensagensPendentes || [])];

    if (pendentes.length === 0) {
      roboTrabalhando = false;
      return;
    }

    pendentes.sort((a, b) => (a.criadoEm || 0) - (b.criadoEm || 0));

    const tarefaAtual = pendentes[0];
    mostrarBloqueador(
      tarefaAtual.nome,
      tarefaAtual.agendador,
      tarefaAtual.criadoEm,
    );

    iniciarFluxoDeEnvio(tarefaAtual, () => {
      removerBloqueador();
      chrome.storage.local.get(
        { mensagensPendentes: [], historicoMensagens: [] },
        (res) => {
          const historico = res.historicoMensagens || [];
          historico.push({ ...tarefaAtual, enviadoEm: Date.now() });

          chrome.storage.local.set(
            {
              historicoMensagens: historico,
              mensagensPendentes: res.mensagensPendentes.filter(
                (i) => i.id !== tarefaAtual.id,
              ),
            },
            () => {
              renderizarLista();
              renderizarHistorico();
              atualizarContadorBadge();
              roboTrabalhando = false;
              setTimeout(() => processarFila(), 1000);
            },
          );
        },
      );
    });
  });
}

function iniciarFluxoDeEnvio(tarefa, finalizarCallback) {
  let jaFinalizado = false;
  const finalizar = () => {
    if (jaFinalizado) return;
    jaFinalizado = true;
    finalizarCallback();
  };
  const { nome, telefone, mensagem, anexo } = tarefa;

  // Garante aba principal de conversas
  const btnConversas = document.querySelector('button[aria-label="Conversas"]');
  if (btnConversas) simularClique(btnConversas);

  setTimeout(() => {
    // Abre painel "Nova conversa"
    const btn =
      document.querySelector('button[aria-label="Nova conversa"]') ||
      document.querySelector('button[aria-label="New chat"]') ||
      document
        .querySelector('span[data-icon="new-chat-outline"]')
        ?.closest("button") ||
      document.querySelector('span[data-icon="chat"]')?.closest("button");
    if (btn) btn.click();

    // Aguarda o drawer de "Nova Conversa" aparecer via polling (até ~5s / 25 tentativas)
    let tentativasDrawer = 0;
    const pollingDrawer = setInterval(() => {
      tentativasDrawer++;

      const drawer = document.querySelector('div[data-testid="new-chat-drawer"]');

      // Ainda aguardando o drawer abrir
      if (!drawer && tentativasDrawer < 25) return;

      clearInterval(pollingDrawer);

      if (!drawer) {
        console.warn("[WAgenda] Drawer 'Nova Conversa' não abriu no tempo esperado. Abortando.");
        return finalizar();
      }

      // Campo de busca garantidamente dentro do drawer correto (Nova Conversa)
      const search =
        drawer.querySelector('div[data-testid="chat-list-search-container"] input') ||
        drawer.querySelector('input[data-tab="3"]') ||
        drawer.querySelector('input[role="textbox"]') ||
        drawer.querySelector('input');

      if (!search) {
        console.warn("[WAgenda] Campo de busca não encontrado dentro do drawer de Nova Conversa.");
        return finalizar();
      }

      // Digita o termo de busca (prioriza TELEFONE com dígitos limpos para achar a conversa/número exato)
      const telDigitos = (telefone || "").replace(/\D/g, "");
      const ddiDigitos =
        telDigitos.length === 10 || telDigitos.length === 11
          ? `55${telDigitos}`
          : telDigitos;
      const nomeLower = (nome || "").toLowerCase();

      // Prioridade: busca por telefone se houver (mínimo 8 dígitos), senão busca por nome
      const termoBusca =
        telDigitos && telDigitos.length >= 8 ? telDigitos : nome || "";
      simularDigitacao(search, termoBusca);

      function isItemValido(item) {
        if (!item) return false;
        if (item.querySelector('[data-testid="section-header"]')) return false;
        const cardText = (item.textContent || "").toLowerCase().trim();
        if (!cardText) return false;
        if (
          cardText.includes("arquivadas") ||
          cardText.includes("archived") ||
          cardText.includes("procurando") ||
          cardText.includes("searching") ||
          cardText.includes("carregando") ||
          cardText.includes("loading")
        ) {
          return false;
        }
        return (
          item.getAttribute("role") === "button" ||
          Boolean(
            item.querySelector(
              'div[role="button"], div[data-testid="cell-frame-container"]',
            ),
          )
        );
      }

      // Função auxiliar: clica no elemento interativo dentro do card (evitando botão "Adicionar aos contatos")
      function clicarCard(card) {
        const roleBtn =
          card.getAttribute("role") === "button"
            ? card
            : card.querySelector('div[role="button"]');
        const cellFrame =
          card.getAttribute("data-testid") === "cell-frame-container"
            ? card
            : card.querySelector('div[data-testid="cell-frame-container"]');
        const spanTitle =
          card.querySelector('[data-testid="cell-frame-title"] span[title]') ||
          card.querySelector("span[title]") ||
          card.querySelector('span[dir="auto"]');

        const alvoPrincipal = roleBtn || cellFrame || spanTitle || card;
        alvoPrincipal.scrollIntoView?.({ block: "nearest" });
        simularClique(alvoPrincipal, "Contato Principal");

        // Fallback: se o drawer continuar aberto após 900ms, tenta clicar no título/cellFrame
        setTimeout(() => {
          const drawerAindaAberto = document.querySelector(
            'div[data-testid="new-chat-drawer"]',
          );
          if (drawerAindaAberto) {
            const alvoFallback =
              (spanTitle && spanTitle !== alvoPrincipal && spanTitle) ||
              (cellFrame && cellFrame !== alvoPrincipal && cellFrame) ||
              card;
            simularClique(alvoFallback, "Contato Fallback");
          }
        }, 900);
      }

      // Aguarda 1s para o WhatsApp filtrar a lista com os termos digitados
      setTimeout(() => {
        let tentativas = 0;
        const polling = setInterval(() => {
          tentativas++;
          const currentDrawer =
            document.querySelector('div[data-testid="new-chat-drawer"]') || drawer;
          const listItems = Array.from(
            currentDrawer.querySelectorAll(
              'div[data-testid^="list-item"], div[data-testid="cell-frame-container"][role="button"]',
            ),
          ).filter(
            (el) =>
              el.getAttribute("data-testid")?.startsWith("list-item") ||
              !el.closest('div[data-testid^="list-item"]'),
          );
          const itensValidos = listItems.filter(isItemValido);
          console.log(
            `[WAgenda] Busca "${termoBusca}" tentativa ${tentativas}: ${itensValidos.length} válidos (${listItems.length} totais)`,
          );

          if (itensValidos.length === 0 && tentativas < 25) return;

          clearInterval(polling);

          // Tenta encontrar o contato nos resultados da busca
          let encontrado = null;
          const sufixoTel = telDigitos.length >= 8 ? telDigitos.slice(-8) : "";

          for (const item of itensValidos) {
            const cardText = (item.textContent || "").toLowerCase();
            const span =
              item.querySelector("span[title]") ||
              item.querySelector('span[dir="auto"]');
            const titleText = (
              span?.getAttribute("title") ||
              span?.textContent ||
              ""
            ).trim();

            console.log(`[WAgenda]   → Resultado encontrado: "${titleText}"`);

            // Se buscou pelo telefone: prioriza item que contenha os dígitos do número, senão pega o primeiro válido
            if (termoBusca === telDigitos) {
              const cardDigitos = (item.textContent || "").replace(/\D/g, "");
              if (!encontrado) encontrado = item;
              if (sufixoTel && cardDigitos.includes(sufixoTel)) {
                encontrado = item;
                break;
              }
              continue;
            }

            // Se buscou pelo nome: valida se o nome confere
            const matchNome =
              nomeLower &&
              (titleText.toLowerCase().includes(nomeLower) ||
                cardText.includes(nomeLower));

            if (matchNome) {
              encontrado = item;
              break;
            }
          }

          if (encontrado) {
            console.log("[WAgenda] Contato encontrado! Abrindo chat...");
            clicarCard(encontrado);
            // Aguarda 2.2s para o chat abrir completamente antes de tentar escrever
            setTimeout(() => executarEnvioMensagem(), 2200);
            return;
          }

          // Fallback: se buscou por telefone e não achou, tenta pelo nome
          const termoFallback =
            termoBusca === telDigitos && nome ? nome : null;

          if (termoFallback) {
            console.log(
              `[WAgenda] Não encontrado por "${termoBusca}". Tentando fallback por nome: "${termoFallback}"`,
            );
            simularDigitacao(search, termoFallback);

            setTimeout(() => {
              const currentDrawer2 =
                document.querySelector('div[data-testid="new-chat-drawer"]') || drawer;
              const items2 = currentDrawer2.querySelectorAll(
                'div[data-testid^="list-item"]',
              );
              let encontrado2 = null;
              for (const item of items2) {
                const cardText = (item.textContent || "").toLowerCase();
                if (
                  cardText.includes("arquivadas") ||
                  cardText.includes("archived")
                )
                  continue;
                const span =
                  item.querySelector("span[title]") ||
                  item.querySelector('span[dir="auto"]');
                const titleText = (
                  span?.getAttribute("title") ||
                  span?.textContent ||
                  ""
                ).trim();

                if (
                  nomeLower &&
                  (titleText.toLowerCase().includes(nomeLower) ||
                    cardText.includes(nomeLower))
                ) {
                  encontrado2 = item;
                  break;
                }
              }

              if (encontrado2) {
                clicarCard(encontrado2);
                setTimeout(() => executarEnvioMensagem(), 2000);
              } else {
                falhaContato();
              }
            }, 1000);
          } else {
            falhaContato();
          }
        }, 200);
      }, 1000);

      // --- Funções auxiliares (acessam closure: nome, telefone, mensagem, anexo, finalizar) ---

      function falhaContato() {
        console.warn(
          `[WAgenda] Contato não localizado: "${nome || telefone}". Pulando.`,
        );
        const back =
          document.querySelector('div[data-testid="new-chat-drawer"] button[aria-label="Voltar"]') ||
          document.querySelector('button[aria-label="Voltar"]') ||
          document
            .querySelector('span[data-icon="back-refreshed"]')
            ?.closest("button") ||
          document.querySelector('span[data-icon="back"]')?.closest("button");
        if (back) simularClique(back);
        finalizar();
      }

      function executarEnvioMensagem() {
        let tentativasCaixa = 0;
        const intervalCaixa = setInterval(() => {
          const caixa =
            document.querySelector(
              'div[data-testid="conversation-compose-box-input"]',
            ) ||
            document.querySelector(
              '#main footer div[contenteditable="true"]',
            ) ||
            document.querySelector(
              '#main div[contenteditable="true"][data-tab="10"]',
            ) ||
            document.querySelector(
              'footer div[contenteditable="true"]',
            ) ||
            document.querySelector(
              '#main div[contenteditable="true"][role="textbox"]',
            ) ||
            document.querySelector('#main div[contenteditable="true"]');

          tentativasCaixa++;
          if (caixa) {
            console.log("[WAgenda] Caixa de mensagem encontrada com sucesso!");
            clearInterval(intervalCaixa);

            if (anexo) {
              try {
                const byteCharacters = atob(anexo.base64.split(",")[1]);
                const byteNumbers = new Array(byteCharacters.length);
                for (let i = 0; i < byteCharacters.length; i++) {
                  byteNumbers[i] = byteCharacters.charCodeAt(i);
                }
                const byteArray = new Uint8Array(byteNumbers);
                const blob = new Blob([byteArray], { type: anexo.tipo });
                const file = new File([blob], anexo.nome, { type: anexo.tipo });

                const dataTransfer = new DataTransfer();
                dataTransfer.items.add(file);
                const pasteEvent = new ClipboardEvent("paste", {
                  bubbles: true,
                  cancelable: true,
                  clipboardData: dataTransfer,
                });
                caixa.dispatchEvent(pasteEvent);

                let tentativasLegenda = 0;
                const intervalLegenda = setInterval(() => {
                  const caixaLegenda =
                    document.querySelector(
                      'div[data-testid="media-caption-input-container"] div[contenteditable="true"]',
                    ) ||
                    document.querySelector(
                      'div[data-testid="media-caption-input-container"] [role="textbox"]',
                    ) ||
                    document.querySelector(
                      'div[data-testid="media-caption-input-container"]',
                    ) ||
                    document.querySelector('div[title="Adicionar legenda"]');

                  tentativasLegenda++;
                  if (caixaLegenda) {
                    clearInterval(intervalLegenda);
                    if (mensagem) simularDigitacao(caixaLegenda, mensagem);

                    let tentativasEnviar = 0;
                    const intervalEnviar = setInterval(() => {
                      const enviar =
                        document.querySelector(
                          'div[role="button"][aria-label^="Enviar"]',
                        ) ||
                        document.querySelector(
                          'button[aria-label^="Enviar"]',
                        ) ||
                        document
                          .querySelector(
                            'span[data-testid="wds-ic-send-filled"]',
                          )
                          ?.closest('div[role="button"], button') ||
                        document
                          .querySelector('span[data-icon="send"]')
                          ?.closest('div[role="button"], button');

                      tentativasEnviar++;
                      if (
                        enviar &&
                        enviar.getAttribute("aria-disabled") !== "true"
                      ) {
                        clearInterval(intervalEnviar);
                        const btnProgramarAnexo = encontrarBotaoProgramar(document);
                        if (btnProgramarAnexo && tarefa.tempo > Date.now()) {
                          programarMensagemNativa(btnProgramarAnexo, tarefa.tempo);
                        } else {
                          enviar.click();
                          setTimeout(finalizar, 2500);
                        }
                      } else if (tentativasEnviar > 30) {
                        clearInterval(intervalEnviar);
                        if (enviar) enviar.click();
                        setTimeout(finalizar, 2500);
                      }
                    }, 200);
                  } else if (tentativasLegenda > 25) {
                    clearInterval(intervalLegenda);
                    finalizar();
                  }
                }, 200);
              } catch (err) {
                console.error("Erro ao processar anexo:", err);
                digitarEEnviarTexto(caixa, mensagem);
              }
            } else {
              digitarEEnviarTexto(caixa, mensagem);
            }
          } else if (tentativasCaixa > 35) {
            clearInterval(intervalCaixa);
            falhaContato();
          }
        }, 200);
      }

      function encontrarBotaoProgramar(escopo = document) {
        const icSchedule = Array.from(
          escopo.querySelectorAll("svg title"),
        ).find((t) => t.textContent?.trim() === "ic-schedule");
        return (
          escopo.querySelector('button[aria-label="Programar mensagem"]') ||
          escopo.querySelector('button[aria-label="Schedule message"]') ||
          icSchedule?.closest("button") ||
          null
        );
      }

      function cliqueUnico(el) {
        if (!el) return;
        el.focus?.();
        const rect = el.getBoundingClientRect?.() || { left: 0, top: 0, width: 10, height: 10 };
        const x = rect.left + Math.max(1, rect.width / 2);
        const y = rect.top + Math.max(1, rect.height / 2);
        const props = {
          bubbles: true,
          cancelable: true,
          view: window,
          detail: 1,
          button: 0,
          buttons: 1,
          clientX: x,
          clientY: y,
          screenX: x,
          screenY: y,
          pointerId: 1,
          pointerType: "mouse",
          isPrimary: true,
        };
        try { el.dispatchEvent(new PointerEvent("pointerdown", props)); } catch (e) {}
        try { el.dispatchEvent(new MouseEvent("mousedown", props)); } catch (e) {}
        try { el.dispatchEvent(new PointerEvent("pointerup", { ...props, buttons: 0 })); } catch (e) {}
        try { el.dispatchEvent(new MouseEvent("mouseup", { ...props, buttons: 0 })); } catch (e) {}
        el.click?.();
      }

      function preencherDataNativa(modal, dataAlvo, concluido) {
        const yyyy = String(dataAlvo.getFullYear());
        const mm = String(dataAlvo.getMonth() + 1).padStart(2, "0");
        const dd = String(dataAlvo.getDate()).padStart(2, "0");
        const dataIso = `${yyyy}-${mm}-${dd}`;

        const encontrarDateInput = () =>
          modal.querySelector('input[name="schedule-date"], input[type="date"]');

        if (encontrarDateInput()) {
          simularDigitacao(encontrarDateInput(), dataIso);
          return setTimeout(concluido, 250);
        }

        const dateTextbox = modal.querySelector('span[role="textbox"]');
        if (!dateTextbox) return concluido();

        const innerSpan =
          dateTextbox.querySelector("span > span") ||
          dateTextbox.querySelector("span") ||
          dateTextbox;

        dateTextbox.focus();
        try {
          dateTextbox.dispatchEvent(new FocusEvent("focus", { bubbles: false }));
          dateTextbox.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
        } catch (e) {}
        cliqueUnico(innerSpan);
        if (innerSpan !== dateTextbox) {
          cliqueUnico(dateTextbox);
        }

        let tentativas = 0;
        const pollDateInput = setInterval(() => {
          tentativas++;
          const dateInput = encontrarDateInput();

          if (!dateInput && tentativas === 4) {
            cliqueUnico(dateTextbox);
          }

          if (!dateInput && tentativas < 15) return;
          clearInterval(pollDateInput);

          if (dateInput) {
            console.log(`[WAgenda] Input schedule-date encontrado! Definindo: ${dataIso}`);
            simularDigitacao(dateInput, dataIso);
          } else {
            console.warn("[WAgenda] Input schedule-date não abriu após clicar.");
          }
          setTimeout(concluido, 250);
        }, 100);
      }

      function programarMensagemNativa(btnProgramar, tempoMs) {
        simularClique(btnProgramar, "Programar Mensagem");

        let tentativasModal = 0;
        const pollModal = setInterval(() => {
          tentativasModal++;
          const modal = document.querySelector(
            'div[data-testid="schedule_time_picker_modal"]',
          );
          if (!modal && tentativasModal < 25) return;
          clearInterval(pollModal);

          if (!modal) {
            console.warn("[WAgenda] Modal 'Programar mensagem' do WhatsApp não abriu.");
            return finalizar();
          }

          const dataAlvo = new Date(tempoMs || Date.now() + 60000);
          const horaStr = `${String(dataAlvo.getHours()).padStart(2, "0")}:${String(dataAlvo.getMinutes()).padStart(2, "0")}`;
          const mesesPt = [
            "janeiro",
            "fevereiro",
            "março",
            "abril",
            "maio",
            "junho",
            "julho",
            "agosto",
            "setembro",
            "outubro",
            "novembro",
            "dezembro",
          ];
          const dataPtEsperada = `${dataAlvo.getDate()} de ${mesesPt[dataAlvo.getMonth()]} de ${dataAlvo.getFullYear()}`;

          const timeInput = modal.querySelector(
            'input[name="schedule-time"], input[type="time"]',
          );
          if (timeInput) {
            simularDigitacao(timeInput, horaStr);
          }

          const confirmarEnvio = () => {
            setTimeout(() => {
              const btnConfirmar = modal.querySelector(
                'div[data-testid="schedule_time_picker_submit_container"] button[aria-label="Programar mensagem"], div[data-testid="schedule_time_picker_submit_container"] button',
              );
              if (
                btnConfirmar &&
                btnConfirmar.getAttribute("aria-disabled") !== "true"
              ) {
                btnConfirmar.click();
              } else {
                console.warn("[WAgenda] Botão confirmar programação desabilitado ou não encontrado.");
              }
              setTimeout(finalizar, 1200);
            }, 350);
          };

          const dateTextbox = modal.querySelector('span[role="textbox"]');
          const dataSpan =
            dateTextbox?.querySelector("span > span") ||
            dateTextbox?.querySelector("span") ||
            dateTextbox;
          const dataAtualTexto = (dataSpan?.textContent || "")
            .trim()
            .toLowerCase();

          console.log(
            `[WAgenda] Data atual no modal: "${dataAtualTexto}" | Esperada: "${dataPtEsperada.toLowerCase()}"`,
          );

          if (dataAtualTexto === dataPtEsperada.toLowerCase()) {
            confirmarEnvio();
          } else {
            setTimeout(() => {
              preencherDataNativa(modal, dataAlvo, confirmarEnvio);
            }, 200);
          }
        }, 200);
      }

      function digitarEEnviarTexto(caixaInput, texto) {
        caixaInput.focus();

        try {
          const dataTransfer = new DataTransfer();
          dataTransfer.setData("text/plain", texto);
          const pasteEvent = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: dataTransfer,
          });
          caixaInput.dispatchEvent(pasteEvent);
        } catch (e) {
          console.error("[WAgenda] Erro no evento paste:", e);
        }

        setTimeout(() => {
          if (
            !caixaInput.textContent ||
            caixaInput.textContent.trim().length === 0
          ) {
            caixaInput.focus();
            document.execCommand("selectAll", false, null);
            document.execCommand("insertText", false, texto);
            caixaInput.dispatchEvent(new Event("input", { bubbles: true }));
          }

          setTimeout(() => {
            const footer = document.querySelector("#main footer") || document;
            const btnProgramar = encontrarBotaoProgramar(footer);

            if (btnProgramar) {
              programarMensagemNativa(btnProgramar, tarefa.tempo);
              return;
            }

            // Fallback caso o botão nativo de programar não esteja disponível
            const enviar =
              document.querySelector('#main footer button[aria-label="Enviar"]') ||
              document.querySelector('#main footer button[aria-label="Send"]') ||
              document.querySelector('#main footer button[data-tab="11"]') ||
              document.querySelector('#main footer div[role="button"][aria-label^="Enviar"]') ||
              document.querySelector('#main footer div[role="button"][aria-label^="Send"]') ||
              document
                .querySelector(
                  '#main footer span[data-testid="wds-ic-send-filled"]',
                )
                ?.closest('button, div[role="button"]') ||
              document
                .querySelector(
                  '#main footer span[data-icon="wds-ic-send-filled"]',
                )
                ?.closest('button, div[role="button"]') ||
              document
                .querySelector('#main footer span[data-icon="send"]')
                ?.closest('button, div[role="button"]');

            if (enviar) {
              enviar.click();
            } else {
              caixaInput.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Enter",
                  code: "Enter",
                  keyCode: 13,
                  which: 13,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            }

            setTimeout(finalizar, 1200);
          }, 500);
        }, 250);
      }
    }, 200);
  }, 400);
}
