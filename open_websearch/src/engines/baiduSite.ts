import axios from 'axios';
import * as cheerio from 'cheerio';
import { readFile } from 'fs/promises';
import { SearchResultBaidu } from '../types.js';

export async function searchBaiduSite(query: string, limit: number): Promise<SearchResultBaidu[]> {
    const cookieHeader = await readFile('/tmp/baidu-cookie.txt', 'utf-8');
    let allResults: SearchResultBaidu[] = [];
    let pn = 0;

    while (allResults.length < limit) {
        const response = await axios.get('https://www.baidu.com/s', {
            params: {
                wd: query,
                pn: pn.toString(),
                ie: "utf-8",
                mod: "1",
                isbd: "1",
                isid: "f7ba1776007bcf9e",
                oq: query,
                tn: "88093251_62_hao_pg",
                usm: "1",
                fenlei: "256",
                rsv_idx: "1",
                rsv_pq: "f7ba1776007bcf9e",
                rsv_t: "8179fxGiNMUh/0dXHrLsJXPlKYbkj9S5QH6rOLHY6pG6OGQ81YqzRTIGjjeMwEfiYQTSiTQIhCJj",
                bs: query,
                rsv_sid: undefined,
                _ss: "1",
                f4s: "1",
                csor: "5",
                _cr1: "30385",
            },
            // headers: {
            //     'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            // }
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36',
                'Referer': 'https://www.baidu.com/',
                'Cookie': cookieHeader.trim()
            }
        });

        const $ = cheerio.load(response.data);
        const results: SearchResultBaidu[] = [];

        $('#content_left').children().each((i, element) => {
            const titleElement = $(element).find('h3');
            const linkElement = $(element).find('a');
            const snippetElement = $(element).find('.cos-row').first();

            if (titleElement.length && linkElement.length) {
                const url = linkElement.attr('href');
                if (url && (url.startsWith('http') || url.startsWith('https'))) {
                    const snippetElementBaidu = $(element).find('.c-font-normal.c-color-text').first();
                    const sourceElement = $(element).find('.cosc-source');
                    const sourceElementIcon = $(element).find('.cosc-source').find('.cos-avatar-img').attr('src');
                    const pTime = $(element).find('.cos-space-mr-3xs.cos-color-text-minor');
                    // results.push({
                    //     title: titleElement.text(),
                    //     url: url,
                    //     description: snippetElementBaidu.attr('aria-label') || snippetElement.text().trim() || '',
                    //     source: sourceElement.text().trim() || '',
                    //     engine: 'baidu'
                    // });

                    const tmpRes: SearchResultBaidu = {
                        url_information: {
                            name: titleElement.text(),
                            time: pTime.text().trim() || '',
                            url: url,
                            source: sourceElement.text().trim() || '',
                            icon: sourceElementIcon || '',
                            engine: 'baidu'
                        },
                        base_snippet: snippetElementBaidu.attr('aria-label') || snippetElement.text().trim() || '',
                        deep_links: [] // 假设你有 deepLinks 数据
                    }
                    if (tmpRes.url_information.source == '') {
                        if (tmpRes.url_information.name.includes('百度百科')) {
                            tmpRes.url_information.source = '百度百科';
                            results.push(tmpRes)
                        }
                    } else {
                        results.push(tmpRes);
                    }  
                }
            }
        });

        allResults = allResults.concat(results);

        if (results.length === 0) {
            console.log('⚠️ No more results, ending early....');
            break;
        }

        pn += 10;
    }

    return allResults.slice(0, limit); // 截取最多 limit 个
}
